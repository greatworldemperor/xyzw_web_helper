import { useLocalStorage } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

import { g_utils, ProtoMsg } from "@/utils/bonProtocol";
import { gameLogger, tokenLogger, wsLogger } from "@/utils/logger";
import { XyzwWebSocketClient } from "@/utils/xyzwWebSocket";

import useIndexedDB from "@/hooks/useIndexedDB";
import { generateRandomSeed } from "@/utils/randomSeed";
import {
  getStableTokenKey,
  transformToken,
  validateEncryptedToken,
} from "@/utils/token";
import {
  hasRefreshSource as hasTokenRefreshSource,
  isBinBackedToken,
  shouldRefreshTokenOnDemand,
} from "@/utils/tokenRefreshPolicy.js";
import {
  getRateLimitRetryMs,
  isRateLimitError,
  isRetryableRefreshError,
  RATE_LIMIT_RESUME_PLAN,
  splitRateLimitResumeBatches,
} from "@/utils/helperTaskRunner";
import { emitPlus, $emit } from "./events/index.js";
import router from "@/router";
import { ipRateLimitGate } from "@/utils/batch/ipRateLimitGate.js";

const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer, clearAll } =
  useIndexedDB();

declare interface TokenData {
  id: string;
  name: string;
  token: string; // 原始Base64 token
  wsUrl: string | null; // 可选的自定义WebSocket URL
  server: string;
  serverId?: string | number;
  roleId?: string | number;
  remark?: string; // 备注信息
  importMethod?: "manual" | "bin" | "url" | "wxQrcode" | "mobile";
  sourceUrl?: string; // 当importMethod为url时，存储url链接
  avatar?: string; // 用户头像URL
  upgradedToPermanent?: boolean; // 是否升级为长期有效
  upgradedAt?: string; // 升级时间
  updatedAt?: string; // 更新时间
}

declare interface WebSocketConnection {
  status: "connecting" | "connected" | "disconnected" | "error";
  client: XyzwWebSocketClient | null;
  lastError: { timestamp: string; error: string } | null;
  tokenId: string;
  sessionId: string;
  createdAt: string;
  lastMessageAt: string | null;
  randomSeedSynced?: boolean;
  lastRandomSeedSource?: number | null;
  lastRandomSeed?: number | null;
  connectionTimeoutTimer?: ReturnType<typeof setTimeout>;
  tokenRefreshInProgress?: boolean;
  autoRefresh?: boolean;
}

declare interface TokenRefreshResult {
  success: boolean;
  retryable: boolean;
  reason: string;
}

declare interface TokenRefreshOptions {
  ignoreCooldown?: boolean;
  notifyFailure?: boolean;
  /**
   * 由调用方自己负责重连时置 true。
   * 用于「建连前的按需刷新」：刷新成功后沿用当前这次连接流程继续，
   * 避免刷新逻辑内部再触发一次 selectToken 重连。
   */
  skipReconnect?: boolean;
}

declare type WebCtx = Record<string, Partial<WebSocketConnection>>;

declare interface ConnectLock {
  tokenId: string;
  operation: "connect" | "disconnect";
  timestamp: number;
  sessionId: string;
}
declare type LockCtx = Record<string, Partial<ConnectLock>>;

// 分组接口定义
declare interface TokenGroup {
  id: string;
  name: string;
  color: string; // 分组颜色，用于UI显示
  tokenKeys: string[]; // 属于该分组的稳定身份键列表（serverId:roleId）
  createdAt?: string;
  updatedAt?: string;
}

export const gameTokens = useLocalStorage<TokenData[]>("gameTokens", []);
export const hasTokens = computed(() => gameTokens.value.length > 0);
export const selectedTokenId = useLocalStorage("selectedTokenId", "");
export const selectedToken = computed(() => {
  return gameTokens.value?.find((token) => token.id === selectedTokenId.value);
});
export const selectedRoleInfo = useLocalStorage<any>("selectedRoleInfo", null);

// 跨标签页连接协调
const activeConnections = useLocalStorage("activeConnections", {});

// Token分组管理
export const tokenGroups = useLocalStorage<TokenGroup[]>("tokenGroups", []);

/**
 * 重构后的Token管理存储
 * 以名称-token列表形式管理多个游戏角色
 */
export const useTokenStore = defineStore("tokens", () => {
  const wsConnections = ref<WebCtx>({}); // WebSocket连接状态
  // 🔴 per-token role_getroleinfo 首帧口径覆盖（蟠桃专用）：payload_setbattleteam 只认
  // App（mix）口径——见 pantaoConfig.PANTAO_PLATFORM_OVERRIDE（2026-11-01 定案）。
  // 仅显式 setRoleInfoOverride 的 token 生效；closeWebSocketConnection 自动清除。
  const roleInfoOverrides = ref<Record<string, Record<string, unknown>>>({});
  const connectionLocks = ref<LockCtx>({}); // 连接操作锁，防止竞态条件

  // ===== 会话初始化去重（2026-11-03 军团BOSS事故）=====
  // 🔴 role_getroleinfo 是会话初始化帧，同一 WS 会话内发第二次会被服务器
  //    200350「登录异常，请稍后再试」拒绝。而初始化代码有两处
  //    （connectionManager.initSessionData / Batch.initializeGameData），叠加执行时
  //    第二发必撞 200350 → 上层误判连接故障 → 「关连→刷新→重连」风暴
  //    （实测 42s 45 次 connect、3 波、军团BOSS 18 号只跑出 6 次 = 漏打）。
  //    以 client 实例为键打标：连接重建（client 更换）后自动失效，新连接第一发照发。
  const sessionInitClients = new Map<string, unknown>();
  const isSessionInited = (tokenId: string): boolean => {
    const client = wsConnections.value[tokenId]?.client;
    return !!client && sessionInitClients.get(tokenId) === client;
  };
  const markSessionInited = (tokenId: string): void => {
    const client = wsConnections.value[tokenId]?.client;
    if (client) sessionInitClients.set(tokenId, client);
  };

  // ===== 统一限流处理控制器（master 2026-11-03 口径：让服务器来限）=====
  // 本地 authuser 预限流器已删除（25/60s 是拍的，批量切号下队列积压滚雪球，
  // 见 2026-11-02 一键竞技场事故）。现在任何命令/刷新命中服务器限流
  // （400340 / 400312 / 200400「操作太快」/ 429 / 限流文案…）→
  //   · 立即弹出【全局唯一】的限流弹窗（提示用户「如方便请换 IP 立刻解除限流」）；
  //   · 按【可调间隔】（默认 60 秒，批量页设置「限流重试间隔」）重试；重试总上限
  //     15 分钟（游戏内冷却最长不超 15 分钟，爬塔极长也在内），到点放弃按失败处理；
  //   · 重试成功 → 自动关窗，继续执行；
  //   · 用户点「已更换 IP，立即重试」→ 重建 WS + 唤醒所有等待者立即重试（不等间隔）；
  //   · 任务被停止/页面卸载 → abort，抛 RATE_LIMIT_ABORTED 结束重试。
  // 弹窗只是「告知 + 可选加速」，不阻塞后台重试；IP 全局共享，故全局只有一份 rateLimitPauseInfo。
  const rateLimitPauseInfo = ref<{
    tokenId: string;
    tokenName?: string;
    cmd: string;
    retryCount: number;
    code?: string | number | null;
  } | null>(null);

  let rateLimitRetryWaiters: Array<
    (reason: "timeout" | "wake" | "abort") => void
  > = [];

  // 显示/刷新限流弹窗（幂等：连续限流只更新进度，不重复弹）
  const notifyRateLimit = (info: {
    tokenId: string;
    tokenName?: string;
    cmd: string;
    retryCount?: number;
    code?: string | number | null;
  }) => {
    const prev = rateLimitPauseInfo.value;
    rateLimitPauseInfo.value = {
      tokenId: info.tokenId,
      tokenName: info.tokenName || prev?.tokenName,
      cmd: info.cmd,
      retryCount: info.retryCount ?? prev?.retryCount ?? 0,
      code: info.code ?? prev?.code ?? null,
    };

    // 🔴 2026-11-09：限流按 IP 计，不按账号。任一账号撞限流就全局关闸，
    //    让批量调度停止取新号 / 停止建连，避免继续往同一个配额窗口塞登录帧
    //    （旧 worker pool 会这么做，等于自己延长限流）。冷却期内重复触发不延长。
    if (ipRateLimitGate.trip(info.code ?? info.cmd ?? "")) {
      const state = ipRateLimitGate.getState();
      wsLogger.warn(
        `🚦 [IP 闸门] 检测到 IP 级限流，全局暂停取新号 ${Math.round(
          getRateLimitRetryMs() / 1000,
        )}s；开闸后按 ${state.staggerMs}ms 全局错峰放行（触发: ${info.cmd}）`,
      );
    }
  };

  // 重试成功 / 限流解除 → 关闭弹窗
  const clearRateLimitPause = () => {
    if (rateLimitPauseInfo.value) {
      rateLimitPauseInfo.value = null;
    }
  };

  // 等待下一次重试：间隔到点，或被「确认 / 中止」提前唤醒
  const waitNextRateLimitRetry = (delayMs?: number): Promise<"timeout" | "wake" | "abort"> =>
    new Promise((resolve) => {
      const waitMs = Number(delayMs) > 0 ? Number(delayMs) : getRateLimitRetryMs();
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter = (reason: "timeout" | "wake" | "abort") => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        rateLimitRetryWaiters = rateLimitRetryWaiters.filter(
          (w) => w !== waiter,
        );
        resolve(reason);
      };
      timer = setTimeout(
        () => waiter("timeout"),
        Math.max(0, Number(waitMs) || 0),
      );
      rateLimitRetryWaiters.push(waiter);
    });

  const flushRateLimitWaiters = (reason: "wake" | "abort") => {
    const waiters = rateLimitRetryWaiters;
    rateLimitRetryWaiters = [];
    waiters.forEach((w) => w(reason));
  };

  const rateLimitAbortError = () => {
    const err = new Error("限流重试已中止") as Error & { code?: string };
    err.code = "RATE_LIMIT_ABORTED";
    return err;
  };

  // 🔴 限流重试总上限（master 2026-11-03 晚口径恢复）：游戏内限流冷却最长不超过
  //    15 分钟（爬塔冷却极长也在 15 分钟内），无人值守重试最多 15 分钟，到点放弃。
  const RATE_LIMIT_MAX_WAIT_MS = 15 * 60 * 1000;

  const rateLimitTimeoutError = () => {
    const err = new Error(
      "限流重试已超过 15 分钟，强制放弃该命令",
    ) as Error & { code?: string };
    err.code = "RATE_LIMIT_TIMEOUT";
    return err;
  };

  // 用户点「已换 IP，立即重试」：
  // ① 断网换 IP 后所有 WS 已失效，必须先重建连接；
  // ② 唤醒等待者（命令级限流 + Token 刷新限流重试）立即重试。
  //
  // 🔴 2026-11-08 收菜批量卡顿实锤修复：旧实现用 Promise.all 在【同一毫秒】重建
  //    全部连接，且直接复用 gameToken.token / gameToken.wsUrl —— 后者内嵌【旧
  //    roleToken】。结果换 IP 后一波 9 连登录立刻再撞 200350（抓包 23:37:32.949
  //    九条 ws.connect 时间戳相同、wsUrl 与首次完全一致），3 秒后 9 个
  //    role_getroleinfo 全灭。现在：强制刷 token → 逐个错峰重建 → 只唤醒
  //    「点击那一刻」的等待者且分批放行。
  const resumeAfterRateLimit = async () => {
    const existingTokenIds = Object.keys(wsConnections.value);
    // 快照：重建期间新入队的等待者（被定时器唤醒后又撞限流重新排队的）不在本轮
    // 唤醒范围，否则会形成「唤醒 → 撞限流 → 再入队 → 再唤醒」的紧密循环。
    const waitersSnapshot = [...rateLimitRetryWaiters];
    const plan = RATE_LIMIT_RESUME_PLAN;

    wsLogger.info(
      `🚦 [限流重试] 用户确认已换 IP，正在为 ${existingTokenIds.length} 个 token 逐个刷新并错峰重建 WebSocket（间隔 ${plan.staggerMs}ms）...`,
    );

    for (let i = 0; i < existingTokenIds.length; i += 1) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, plan.staggerMs));
      }
      const tokenId = existingTokenIds[i];
      const gameToken = gameTokens.value.find((t) => t.id === tokenId);
      if (!gameToken) continue;

      let effectiveToken = gameToken.token;
      let customWsUrl = gameToken.wsUrl || null;
      // 保存的 wsUrl 往往内嵌旧 roleToken（agent?p={"roleToken":...}），
      // 换 IP 后继续复用必然被服务端判「登录异常」。用户手填的代理 URL
      // 不含 roleToken，要原样保留，不能误删。
      // 🔴 无论后面刷新成不成功都要先作废：刷新失败时若还拿旧 wsUrl 建连，
      //    等于换 IP 白换；置 null 后 createWebSocketConnection 至少会走
      //    「现算 URL + 内部按需刷新」兜底。
      const embeddedRoleToken = customWsUrl?.includes("roleToken") ?? false;
      if (embeddedRoleToken) {
        customWsUrl = null;
        updateToken(tokenId, { wsUrl: null });
      }

      try {
        if (hasTokenRefreshSource(gameToken)) {
          const refreshed = await resolveRefreshedToken(gameToken);
          if (validateEncryptedToken(refreshed)) {
            effectiveToken = refreshed;
            updateToken(tokenId, { token: refreshed });
            wsLogger.info(`🚦 [限流重试] 已刷新 roleToken [${tokenId}]`);
          }
        }
      } catch (e: any) {
        // 刷新失败（例如 authuser 仍在限流）：不阻断本次重建，
        // createWebSocketConnection 内部还有「按需刷新」兜底。
        wsLogger.warn(
          `🚦 [限流重试] 刷新 roleToken 失败 [${tokenId}]，沿用现有 token 重建: ${e?.message || e}`,
        );
      }

      try {
        await createWebSocketConnection(tokenId, effectiveToken, customWsUrl);
      } catch (e: any) {
        wsLogger.error(
          `🚦 [限流重试] 重建连接失败 [${tokenId}]: ${e?.message || e}`,
        );
      }
    }

    // 给连接建立、心跳同步留一点缓冲
    await new Promise((r) => setTimeout(r, plan.settleMs));

    const batches = splitRateLimitResumeBatches(
      waitersSnapshot,
      plan.wakeBatchSize,
    );
    wsLogger.info(
      `🚦 [限流重试] WebSocket 重建完成，分 ${batches.length} 批唤醒 ${waitersSnapshot.length} 个等待命令（每批最多 ${plan.wakeBatchSize} 个）`,
    );
    for (let i = 0; i < batches.length; i += 1) {
      const batch = batches[i];
      // 只从全局队列摘掉本批，其余继续按各自的 60s 间隔等待
      rateLimitRetryWaiters = rateLimitRetryWaiters.filter(
        (w) => !batch.includes(w),
      );
      batch.forEach((w) => w("wake"));
      if (i < batches.length - 1) {
        await new Promise((r) => setTimeout(r, plan.wakeGapMs));
      }
    }

    // 先唤醒当前等待的命令，再开闸让批量调度取新号 —— 两波登录帧不要挤在一起。
    ipRateLimitGate.resume();
    wsLogger.info(
      "🚦 [IP 闸门] 用户已换 IP，闸门立即打开，后续账号按全局错峰节奏放行",
    );
  };

  // 任务被停止 / 页面卸载：终止所有正在等待的限流重试
  const abortRateLimitRetry = () => {
    flushRateLimitWaiters("abort");
    rateLimitPauseInfo.value = null;
  };

  // 用户点「放弃」：终止本次限流等待（各命令抛 RATE_LIMIT_ABORTED → 业务层按失败处理并继续下一个）
  const abandonRateLimitRetry = () => {
    wsLogger.warn(
      "🚦 [限流] 用户点击「放弃」，终止本次限流等待，相关命令按失败处理",
    );
    abortRateLimitRetry();
    // 用户主动「不等了」→ 开闸让批量调度继续取号，否则 worker 会白等一整个冷却。
    // nextSlot 仍保留全局错峰，不会立刻又打出一波登录（可能再撞，撞了会重新关闸）。
    ipRateLimitGate.resume();
  };

  // 游戏数据存储
  const gameData = ref({
    roleInfo: null,
    legionInfo: null,
    commonActivityInfo: null, // 消耗活动进度
    bossTowerInfo: null, //宝库
    evoTowerInfo: null, //怪异塔
    presetTeam: null,
    battleVersion: null as number | null, // 战斗版本号
    studyStatus: {
      isAnswering: false,
      questionCount: 0,
      answeredCount: 0,
      status: "", // '', 'starting', 'answering', 'claiming_rewards', 'completed'
      timestamp: null,
    },
    lastUpdated: null as string | null,
  });

  // 获取当前选中token的角色信息
  const selectedTokenRoleInfo = computed(() => {
    return gameData.value.roleInfo;
  });

  const readStatisticsValue = (stats: any, key: string) => {
    if (!stats) return undefined;
    try {
      if (typeof stats.get === "function") {
        return stats.get(key);
      }
      if (Object.prototype.hasOwnProperty.call(stats, key)) {
        return stats[key];
      }
    } catch (error) {
      gameLogger.warn("读取统计数据失败:", error);
    }
    return undefined;
  };

  const extractLastLoginTimestamp = (payload: any) => {
    if (!payload) return null;

    const candidateSources = [
      payload?.role?.statistics,
      payload?.statistics,
      payload?.role?.statisticsTime,
      payload?.statisticsTime,
    ];

    const candidateKeys = [
      "last:login:time",
      "lastLoginTime",
      "last_login_time",
    ];

    for (const stats of candidateSources) {
      if (!stats) continue;
      for (const key of candidateKeys) {
        const value = readStatisticsValue(stats, key);
        if (value !== undefined && value !== null) {
          const numeric = Number(value);
          if (!Number.isNaN(numeric) && numeric > 0) {
            return numeric;
          }
        }
      }
    }
    return null;
  };

  const syncRandomSeedFromStatistics = (
    tokenId: string,
    rolePayload: any,
    client: XyzwWebSocketClient | null,
  ) => {
    if (!client) return;
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      return;
    }

    const lastLoginTime = extractLastLoginTimestamp(rolePayload);
    if (!lastLoginTime) {
      return;
    }

    if (
      connection.randomSeedSynced &&
      connection.lastRandomSeedSource === lastLoginTime
    ) {
      return;
    }

    const randomSeed = generateRandomSeed(lastLoginTime);

    try {
      client.send("system_custom", {
        key: "randomSeed",
        value: randomSeed,
      });
      connection.randomSeedSynced = true;
      connection.lastRandomSeedSource = lastLoginTime;
      connection.lastRandomSeed = randomSeed;
      wsLogger.info(`同步 randomSeed [${tokenId}]`, {
        lastLoginTime,
        randomSeed,
      });
    } catch (error) {
      wsLogger.error(`发送 randomSeed 失败 [${tokenId}]`, error);
    }
  };

  // ===== 连接诊断（master 2026-09-30：批量页 WSS/Token 链路录制，供 bin 实测对比）=====
  // 录制开关默认关闭；关闭时零开销（录制点第一个判断就是开关，不序列化不进数组）。
  interface ConnectionDiagEntry {
    t: number;
    tokenId: string;
    kind: string;
    [key: string]: unknown;
  }
  const connectionDiagnosticsEnabled = ref(false);
  const connectionDiagnostics: ConnectionDiagEntry[] = [];
  const CONNECTION_DIAG_MAX = 800;
  const pushConnectionDiag = (entry: ConnectionDiagEntry) => {
    if (!connectionDiagnosticsEnabled.value) return;
    connectionDiagnostics.push({ ...entry });
    if (connectionDiagnostics.length > CONNECTION_DIAG_MAX) {
      connectionDiagnostics.splice(
        0,
        connectionDiagnostics.length - CONNECTION_DIAG_MAX,
      );
    }
  };
  const safeDiagPreview = (value: unknown, max = 600) => {
    try {
      const s = typeof value === "string" ? value : JSON.stringify(value);
      return s.length > max ? s.slice(0, max) + `…(len=${s.length})` : s;
    } catch {
      return String(value).slice(0, max);
    }
  };
  const arrayBufferToBase64 = (buf: ArrayBuffer | Uint8Array) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(
        ...Array.from(bytes.subarray(i, i + chunk)),
      );
    }
    return btoa(binary);
  };

  // Token管理
  const addToken = (tokenData: TokenData) => {
    /**
     * 稳定键查重（master 2026-10-07 bug 修复：bin 重导后新老角色并存）。
     * token id = bin 内容 MD5，角色重新登录/重导后必变——所有按 id 查重的导入链
     * 都会查不到旧记录而追加，同一角色出现两份（旧的那份 bin 已过期）。
     * 现在：同角色（serverId:roleId）已存在 → 保留旧 id 原地更新，
     * 按 token id 记录的外部配置（蟠桃勾选/俱乐部缓存等）自动接上不悬空。
     */
    const sKey = getStableTokenKey(tokenData.serverId, tokenData.roleId);
    if (sKey) {
      const existing = gameTokens.value.find(
        (t) => getStableTokenKey(t.serverId, t.roleId) === sKey,
      );
      if (existing) {
        const updated = {
          ...existing,
          ...tokenData,
          id: existing.id, // 强制保留旧 id（tokenData 可能带新 MD5 id）
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString(),
        };
        gameTokens.value[gameTokens.value.indexOf(existing)] = updated;
        return updated;
      }
    }

    let id =
      tokenData.id ||
      `token_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const newToken = {
      id: id,
      name: tokenData.name,
      token: tokenData.token, // 保存原始Base64 token
      wsUrl: tokenData.wsUrl || null, // 可选的自定义WebSocket URL
      server: tokenData.server || "",
      serverId: tokenData.serverId,
      roleId: tokenData.roleId,
      remark: tokenData.remark || "", // 备注信息
      level: tokenData.level || 1,
      profession: tokenData.profession || "",
      createdAt: new Date().toISOString(),
      lastUsed: new Date().toISOString(),
      isActive: true,
      // URL获取相关信息
      sourceUrl: tokenData.sourceUrl || null, // Token来源URL（用于刷新）
      importMethod: tokenData.importMethod || "manual", // 导入方式：manual 或 url
      avatar: tokenData.avatar || "", // 用户头像
    };

    gameTokens.value.push(newToken);
    return newToken;
  };

  const updateToken = (tokenId: string, updates: Partial<TokenData>) => {
    const index = gameTokens.value.findIndex((token) => token.id === tokenId);
    if (index !== -1) {
      gameTokens.value[index] = {
        ...gameTokens.value[index],
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      return true;
    }
    return false;
  };

  const removeToken = async (tokenId: string) => {
    gameTokens.value = gameTokens.value.filter((token) => token.id !== tokenId);

    // 关闭对应的WebSocket连接
    if (wsConnections.value[tokenId]) {
      closeWebSocketConnection(tokenId);
    }

    // 如果删除的是当前选中token，清除选中状态
    if (selectedTokenId.value === tokenId) {
      selectedTokenId.value = null;
    }

    // 同时删除IndexedDB中的数据
    await deleteArrayBuffer(tokenId);

    return true;
  };

  const selectToken = (tokenId: string, forceReconnect = false) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (!token) {
      return null;
    }

    // 检查是否已经是当前选中的token
    const isAlreadySelected = selectedTokenId.value === tokenId;
    const existingConnection = wsConnections.value[tokenId];
    const isConnected = existingConnection?.status === "connected";
    const isConnecting = existingConnection?.status === "connecting";

    tokenLogger.debug(`选择Token: ${tokenId}`, {
      isAlreadySelected,
      isConnected,
      isConnecting,
      forceReconnect,
    });

    // 更新选中状态
    selectedTokenId.value = tokenId;

    // 更新最后使用时间
    updateToken(tokenId, { lastUsed: new Date().toISOString() });
    //避免点击断开链接
    if (isConnected) {
      return token;
    }
    // 智能连接判断
    const shouldCreateConnection =
      forceReconnect || // 强制重连
      !isAlreadySelected || // 首次选择此token
      !existingConnection || // 没有现有连接
      existingConnection.status === "disconnected" || // 连接已断开
      existingConnection.status === "error"; // 连接出错

    if (shouldCreateConnection) {
      if (isAlreadySelected && !forceReconnect) {
        wsLogger.info(`Token已选中但无连接，创建新连接: ${tokenId}`);
      } else if (!isAlreadySelected) {
        wsLogger.info(`切换到新Token，创建连接: ${tokenId}`);
      } else if (forceReconnect) {
        wsLogger.info(`强制重连Token: ${tokenId}`);
      }

      // 创建WebSocket连接
      createWebSocketConnection(tokenId, token.token, token.wsUrl);
    } else {
      if (isConnected) {
        wsLogger.debug(`Token已连接，跳过连接创建: ${tokenId}`);
      } else if (isConnecting) {
        wsLogger.debug(`Token连接中，跳过连接创建: ${tokenId}`);
      } else {
        wsLogger.debug(`Token已选中且有连接，跳过连接创建: ${tokenId}`);
      }
    }

    return token;
  };

  // Token刷新尝试记录
  const tokenRefreshAttempts = ref<Record<string, number>>({});

  const reportTokenRefreshFailure = (tokenId: string, reason: string) => {
    const token = gameTokens.value.find((item) => item.id === tokenId);
    $emit.emit("token:refresh:failed", {
      tokenId,
      tokenName: token?.name || tokenId,
      reason,
      timestamp: Date.now(),
    });
  };

  // 用导入时保存的来源（URL 源地址 / IndexedDB 中的 BIN）重新换取一份 role token
  // 这是唯一一处真正去「刷 token」的实现，连接前的按需刷新与失败自动刷新共用它
  const resolveRefreshedToken = async (gameToken: any): Promise<string> => {
    if (gameToken.importMethod === "url" && gameToken.sourceUrl) {
      // URL形式token刷新（本地预限流器已删，限流交由 attemptTokenRefreshWithResult 统一等待重试）
      const token = await (async () => {
        // 🔴 带 15s 超时：刷新接口悬挂时快速失败（走 ensureTokenAvailable 的兜底）
        const response = await fetch(gameToken.sourceUrl, {
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
          throw new Error(`Token刷新接口请求失败: ${response.status}`);
        }
        const data = await response.json();
        if (!validateEncryptedToken(data.token)) {
          throw new Error("刷新接口返回的Token不是有效的加密Token");
        }
        return data.token;
      })();
      return token;
    }

    if (isBinBackedToken(gameToken)) {
      // Bin形式token刷新
      let userToken: ArrayBuffer | null = await getArrayBuffer(gameToken.id);
      let usedOldKey = false;

      if (!userToken) {
        const tokenByName = await getArrayBuffer(gameToken.name);
        if (tokenByName) {
          userToken = tokenByName;
          usedOldKey = true;
        }
      }

      if (!userToken) {
        throw new Error("未找到BIN数据");
      }

      pushConnectionDiag({
        t: Date.now(),
        tokenId: gameToken.id,
        kind: "refresh.req",
        binB64: arrayBufferToBase64(userToken),
      });
      const token = await transformToken(userToken);
      pushConnectionDiag({
        t: Date.now(),
        tokenId: gameToken.id,
        kind: "refresh.token",
        token,
      });
      if (!validateEncryptedToken(token)) {
        throw new Error("BIN转换结果不是有效的加密Token");
      }
      if (usedOldKey) {
        const saved = await storeArrayBuffer(gameToken.id, userToken);
        if (saved) {
          await deleteArrayBuffer(gameToken.name);
        }
      }
      return token;
    }

    throw new Error("未找到可用的Token刷新来源");
  };

  // Token 刷新（统一限流等待版，master 2026-11-03 口径）：
  // 刷新失败若是限流 / 连接类错误（切 IP 过程中的瞬断是常态），进入全局限流等待：
  // 弹窗提示换 IP + 按可调间隔（默认 60s）重试；用户点「已更换 IP，立即重试」
  // 会唤醒本等待立即重试；用户点「放弃」/任务停止 → 抛 RATE_LIMIT_ABORTED 路径按失败返回。
  // 只有明确判死的错误（无刷新来源 / 无 BIN / 服务器明确拒绝）才立即返回 retryable=false。
  const attemptTokenRefreshWithResult = async (
    tokenId: string,
    forceReconnect = false,
    options: TokenRefreshOptions = {},
  ): Promise<TokenRefreshResult> => {
    // 检查冷却时间 (10秒)
    const lastAttempt = tokenRefreshAttempts.value[tokenId] || 0;
    const now = Date.now();
    if (!options.ignoreCooldown && now - lastAttempt < 10000) {
      wsLogger.warn(`Token刷新过于频繁，跳过 [${tokenId}]`);
      return {
        success: false,
        retryable: true,
        reason: "Token刷新冷却中",
      };
    }
    tokenRefreshAttempts.value[tokenId] = now;

    const gameToken = gameTokens.value.find((t) => t.id === tokenId);
    if (!gameToken) {
      return {
        success: false,
        retryable: false,
        reason: "未找到Token",
      };
    }

    let refreshWaitStartedAt = 0; // 首次进入限流等待的时刻（15 分钟上限）
    for (let refreshAttempt = 1; ; refreshAttempt++) {
      wsLogger.info(
        `尝试自动刷新Token [${tokenId}]${refreshAttempt > 1 ? `（第 ${refreshAttempt} 次尝试）` : ""}`,
      );
      let failureReason = "未找到可用的Token刷新来源";

      try {
        const token = await resolveRefreshedToken(gameToken);
        updateToken(tokenId, { ...gameToken, token });

        wsLogger.info(
          `Token刷新成功 [${tokenId}]${refreshAttempt > 1 ? `（第 ${refreshAttempt} 次尝试）` : ""}`,
        );
        // Token 刷新成功 → 限流窗口自动关闭
        clearRateLimitPause();

        const currentPath = router.currentRoute.value.path;
        const shouldReconnect =
          !options.skipReconnect &&
          (forceReconnect ||
            currentPath === "/tokens" ||
            currentPath === "/admin/game-features");

        if (shouldReconnect) {
          wsLogger.info(`触发自动重连 [${tokenId}]`);
          // 重置重连状态以允许立即重连
          if (wsConnections.value[tokenId]) {
            wsConnections.value[tokenId].reconnectAttempts = 0;
          }
          selectToken(tokenId, true);
        }
        return { success: true, retryable: false, reason: "" };
      } catch (error: any) {
        failureReason = error instanceof Error ? error.message : String(error);
        wsLogger.error(`Token刷新过程出错 [${tokenId}]:`, error);

        if (!isRetryableRefreshError(error)) {
          wsLogger.error(
            `Token刷新失败 [${tokenId}]，无法重试，请手动重新导入: ${failureReason}`,
          );
          if (options.notifyFailure !== false) {
            reportTokenRefreshFailure(tokenId, failureReason);
          }
          return { success: false, retryable: false, reason: failureReason };
        }
      }

      // 可重试（限流 / 登录限流 / 切 IP 断网 / 网关抖动）→ 全局弹窗 + 等待后重试
      // 🔴 15 分钟总上限（master 2026-11-03 晚口径）：游戏内冷却最长不超 15 分钟，
      //    无人值守重试到点放弃本次刷新，按失败处理，不空转
      if (!refreshWaitStartedAt) {
        refreshWaitStartedAt = Date.now();
      }
      if (Date.now() - refreshWaitStartedAt >= RATE_LIMIT_MAX_WAIT_MS) {
        clearRateLimitPause();
        wsLogger.error(
          `🚦 [限流] Token 刷新 [${tokenId}] 重试已超过 15 分钟仍未成功，放弃本次刷新`,
        );
        if (options.notifyFailure !== false) {
          reportTokenRefreshFailure(tokenId, "限流重试已超过 15 分钟");
        }
        return {
          success: false,
          retryable: false,
          reason: "限流重试已超过 15 分钟",
        };
      }
      notifyRateLimit({
        tokenId,
        tokenName: gameToken.name,
        cmd: `Token 刷新失败（${failureReason}）`,
        retryCount: refreshAttempt,
        code: null,
      });
      // 间隔加 ±10% 抖动：多线程同时进入等待时避免同一瞬间集体重试（波状冲击）。
      // master 口径（2026-11-03）：严格等同一可调间隔（默认 60s）重试，与普通限流一致。
      const delayMs = Math.round(
        getRateLimitRetryMs() * (0.9 + Math.random() * 0.2),
      );
      wsLogger.warn(
        `🚦 [限流] Token 刷新失败 [${tokenId}]（${failureReason}），${Math.round(delayMs / 1000)} 秒后重试（第 ${refreshAttempt} 次）`,
      );
      const reason = await waitNextRateLimitRetry(delayMs);
      if (reason === "abort") {
        wsLogger.warn(`🚦 [限流] Token 刷新等待被中止 [${tokenId}]，按失败处理`);
        if (options.notifyFailure !== false) {
          reportTokenRefreshFailure(tokenId, "限流重试已中止");
        }
        return { success: false, retryable: false, reason: "限流重试已中止" };
      }
      // timeout / wake（用户确认已换 IP）→ 立即进入下一轮重试
    }
  };

  /**
   * 按需刷新（导入时不预取 role token 的配套逻辑）：
   * BIN 导入只保存 BIN + 空 token，第一次真正要建连时如果 token 为空 / 无效 / 过期，
   * 就用保存的 BIN（或 URL 源地址）换一份新的。
   *
   * 返回可用的 token 字符串；token 已可用或没有可刷新来源时返回 null，
   * 由原有逻辑决定后续（手动 token 仍然走「Token无效」报错）。
   */
  const ensureTokenAvailable = async (
    tokenId: string,
  ): Promise<string | null> => {
    const gameToken = gameTokens.value.find((t) => t.id === tokenId);
    if (!gameToken) return null;

    // 已有可用 token，或该 token 没有可刷新来源（如手动导入）：直接交给原有逻辑
    if (!shouldRefreshTokenOnDemand(gameToken)) return null;

    wsLogger.info(`Token 为空或已失效，按需刷新 [${tokenId}]`);
    try {
      const token = await resolveRefreshedToken(gameToken);
      updateToken(tokenId, { token });
      wsLogger.info(`按需刷新成功 [${tokenId}]`);
      return token;
    } catch (error: any) {
      const reason = error instanceof Error ? error.message : String(error);
      wsLogger.error(`按需刷新失败 [${tokenId}]: ${reason}`);
      reportTokenRefreshFailure(tokenId, reason);
      return null;
    }
  };

  // 保持原有布尔返回值，供普通连接和界面流程继续使用
  const attemptTokenRefresh = async (
    tokenId: string,
    forceReconnect = false,
  ) => {
    const result = await attemptTokenRefreshWithResult(
      tokenId,
      forceReconnect,
    );
    return result.success;
  };

  // 游戏消息处理
  const handleGameMessage = async (
    tokenId: string,
    message: ProtoMsg,
    client: any,
  ) => {
    try {
      if (!message) {
        gameLogger.warn(`消息处理跳过 [${tokenId}]: 无效消息`);
        return;
      }
      if (message.error) {
        const errText = String(message.error).toLowerCase();
        gameLogger.warn(`消息处理跳过 [${tokenId}]:`, message.error);
        if (errText.includes("token") && errText.includes("expired")) {
          const conn = wsConnections.value[tokenId];
          if (conn) {
            conn.status = "error";
            conn.lastError = {
              timestamp: new Date().toISOString(),
              error: "token expired",
            };
          }

          const gameToken = gameTokens.value.find((t) => t.id === tokenId);
          if (gameToken) {
            // 调用统一的Token刷新逻辑
            const refreshed = await attemptTokenRefresh(tokenId);
            if (!refreshed) {
              wsLogger.error(
                `Token 已过期且无法自动刷新，请重新导入 [${tokenId}]`,
              );
            }
          }
        }
        return;
      }

      const cmd = message.cmd?.toLowerCase();
      const body = message.getData();

      if (cmd === "role_getroleinforesp") {
        syncRandomSeedFromStatistics(tokenId, body, client);

        // 更新头像
        if (body?.role?.headImg) {
          const token = gameTokens.value.find((t) => t.id === tokenId);
          if (token && token.avatar !== body.role.headImg) {
            updateToken(tokenId, { avatar: body.role.headImg });
            wsLogger.debug(`更新头像 [${tokenId}]: ${body.role.headImg}`);
          }
        }
      }

      emitPlus(cmd, {
        tokenId,
        body,
        message,
        client,
        gameData,
      });

      gameLogger.gameMessage(tokenId, cmd, !!body);
    } catch (error) {
      gameLogger.error(`处理消息失败 [${tokenId}]:`, error);
    }
  };

  // 验证token有效性
  const validateToken = (token: any) => {
    if (!token) return false;
    if (typeof token !== "string") return false;
    if (token.trim().length === 0) return false;
    // 简单检查：token应该至少有一定长度
    if (token.trim().length < 10) return false;
    return true;
  };

  // Base64解析功能（增强版）
  const parseBase64Token = (base64String: string) => {
    try {
      // 输入验证
      if (!base64String || typeof base64String !== "string") {
        throw new Error("Token字符串无效");
      }

      // 移除可能的前缀和空格
      const cleanBase64 = base64String.replace(/^data:.*base64,/, "").trim();

      if (cleanBase64.length === 0) {
        throw new Error("Token字符串为空");
      }

      // 解码base64
      let decoded;
      try {
        decoded = atob(cleanBase64);
      } catch (decodeError) {
        // 如果不是有效的Base64，作为纯文本token处理
        decoded = base64String.trim();
      }

      // 尝试解析为JSON
      let tokenData;
      try {
        tokenData = JSON.parse(decoded);
      } catch {
        // 不是JSON格式，作为纯token处理
        tokenData = { token: decoded };
      }

      // 提取实际token
      const actualToken = tokenData.token || tokenData.gameToken || decoded;

      // 验证token有效性
      if (!validateToken(actualToken)) {
        throw new Error(`提取的token无效: "${actualToken}"`);
      }

      return {
        success: true,
        data: {
          ...tokenData,
          actualToken, // 添加提取出的实际token
        },
      };
    } catch (error) {
      return {
        success: false,
        error: "解析失败：" + error.message,
      };
    }
  };

  const importBase64Token = (
    name: string,
    base64String: string,
    additionalInfo = {},
  ) => {
    const parseResult = parseBase64Token(base64String);

    if (!parseResult.success) {
      return {
        success: false,
        error: parseResult.error,
        message: `Token "${name}" 导入失败: ${parseResult.error}`,
      };
    }

    const tokenData = {
      name,
      token: parseResult.data.actualToken, // 使用验证过的实际token
      ...additionalInfo,
      ...parseResult.data, // 解析出的数据覆盖手动输入
    };

    try {
      const newToken = addToken(tokenData);

      // 添加更多验证信息到成功消息
      const tokenInfo = parseResult.data.actualToken;
      const displayToken =
        tokenInfo.length > 20
          ? `${tokenInfo.substring(0, 10)}...${tokenInfo.substring(tokenInfo.length - 6)}`
          : tokenInfo;

      return {
        success: true,
        token: newToken,
        tokenName: name,
        message: `Token "${name}" 导入成功`,
        details: `实际Token: ${displayToken}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        message: `Token "${name}" 添加失败: ${error.message}`,
      };
    }
  };

  // 连接管理辅助函数
  const generateSessionId = () =>
    "session_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9);
  const currentSessionId = generateSessionId();

  // 获取连接锁
  const acquireConnectionLock = async (
    tokenId: string,
    operation = "connect",
  ) => {
    const lockKey = `${tokenId}_${operation}`;
    const connect = connectionLocks.value;
    if (connect[lockKey]) {
      wsLogger.debug(`等待连接锁释放: ${tokenId} (${operation})`);
      // 等待现有操作完成，最多等待10秒
      let attempts = 0;
      while (connect[lockKey] && attempts < 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        attempts++;
      }
      if (connect[lockKey]) {
        wsLogger.warn(`连接锁等待超时: ${tokenId} (${operation})`);
        return false;
      }
    }
    connect[lockKey] = {
      tokenId,
      operation,
      timestamp: Date.now(),
      sessionId: currentSessionId,
    };
    wsLogger.connectionLock(tokenId, operation, true);
    return true;
  };

  // 释放连接锁
  const releaseConnectionLock = (tokenId: string, operation = "connect") => {
    const lockKey = `${tokenId}_${operation}`;
    if (connectionLocks.value[lockKey]) {
      delete connectionLocks.value[lockKey];
      wsLogger.connectionLock(tokenId, operation, false);
    }
  };

  // 更新跨标签页连接状态
  const updateCrossTabConnectionState = (
    tokenId: string,
    action: string,
    sessionId: string = currentSessionId,
  ) => {
    let state = useLocalStorage(`ws_connection_${tokenId}`, {
      action, // 'connecting', 'connected', 'disconnecting', 'disconnected'
      sessionId,
      timestamp: Date.now(),
      url: window.location.href,
    });

    if (activeConnections.value) {
      activeConnections.value[tokenId] = state.value;
    }
  };

  // 检查是否有其他标签页的活跃连接
  const checkCrossTabConnection = (tokenId: string) => {
    const storageKey = `ws_connection_${tokenId}`;
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const state = JSON.parse(stored);
        const isRecent = Date.now() - state.timestamp < 30000; // 30秒内的状态认为是活跃的
        const isDifferentSession = state.sessionId !== currentSessionId;

        if (
          isRecent &&
          isDifferentSession &&
          (state.action === "connecting" || state.action === "connected")
        ) {
          wsLogger.debug(`检测到其他标签页的活跃连接: ${tokenId}`);
          return state;
        }
      }
    } catch (error) {
      wsLogger.warn("检查跨标签页连接状态失败:", error);
    }
    return null;
  };

  // WebSocket连接管理（重构版 - 防重连）
  const createWebSocketConnection = async (
    tokenId: string,
    base64Token: string,
    customWsUrl = null,
    options: {
      monitorTimeout?: boolean;
      connectionTimeoutMs?: number;
      autoRefresh?: boolean;
    } = {},
  ) => {
    wsLogger.info(`开始创建连接: ${tokenId}`);

    // 1. 获取连接锁，防止竞态条件
    const lockAcquired = await acquireConnectionLock(tokenId, "connect");
    if (!lockAcquired) {
      wsLogger.error(`无法获取连接锁: ${tokenId}`);
      return null;
    }

    try {
      // 2. 检查跨标签页连接状态
      const crossTabState = checkCrossTabConnection(tokenId);
      if (crossTabState) {
        wsLogger.debug(`跳过创建，其他标签页已有连接: ${tokenId}`);
        releaseConnectionLock(tokenId, "connect");
        return null;
      }

      // 3. 更新跨标签页状态为连接中
      updateCrossTabConnectionState(tokenId, "connecting");

      // 4. 如果存在现有连接，先优雅关闭
      if (wsConnections.value[tokenId]) {
        wsLogger.debug(`优雅关闭现有连接: ${tokenId}`);
        await closeWebSocketConnectionAsync(tokenId);
      }

      // 5. 解析token
      // BIN 导入时不再预取 role token（生命周期很短），首次建连前若为空/无效/过期，先按需刷新
      let effectiveToken = base64Token;
      let refreshAttempted = false;
      if (!customWsUrl && !validateToken(effectiveToken)) {
        const currentToken = gameTokens.value.find((t) => t.id === tokenId);
        refreshAttempted = !!currentToken && hasTokenRefreshSource(currentToken);
        const refreshed = await ensureTokenAvailable(tokenId);
        if (refreshed) {
          effectiveToken = refreshed;
        }
      }

      const parseResult = parseBase64Token(effectiveToken);
      let actualToken;
      if (parseResult.success) {
        actualToken = parseResult.data.actualToken;
      } else {
        if (validateToken(effectiveToken)) {
          actualToken = effectiveToken;
        } else {
          throw new Error(
            refreshAttempted
              ? "Token 为空或已失效，且自动刷新失败，请重新导入 BIN"
              : `Token无效: ${parseResult.error}`,
          );
        }
      }
      // 6. 构建WebSocket URL
      const baseWsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(actualToken)}&e=x&lang=chinese`;

      const wsUrl = customWsUrl || baseWsUrl;
      pushConnectionDiag({
        t: Date.now(),
        tokenId,
        kind: "ws.connect",
        wsUrl,
        actualToken,
      });

      wsLogger.debug(
        `Token: ${actualToken.substring(0, 10)}...${actualToken.slice(-4)}`,
      );

      // 7. 创建新的WebSocket客户端（增强版）
      const wsClient = new XyzwWebSocketClient({
        url: wsUrl,
        utils: g_utils,
        heartbeatMs: 5000,
      });

      // 7.5 诊断录制：包装 sendWithPromise（开关关闭时直通，零序列化开销）
      const origSendWithPromise = wsClient.sendWithPromise.bind(wsClient);
      (wsClient as any).sendWithPromise = (
        cmd: string,
        params: any,
        timeoutMs?: number,
      ) => {
        if (!connectionDiagnosticsEnabled.value) {
          return origSendWithPromise(cmd, params, timeoutMs);
        }
        const startedAt = Date.now();
        pushConnectionDiag({
          t: startedAt,
          tokenId,
          kind: "ws.send",
          cmd,
          params: safeDiagPreview(params, 300),
        });
        return origSendWithPromise(cmd, params, timeoutMs).then(
          (body: unknown) => {
            pushConnectionDiag({
              t: Date.now(),
              tokenId,
              kind: "ws.resp",
              cmd,
              ms: Date.now() - startedAt,
              body: safeDiagPreview(body, 600),
            });
            return body;
          },
          (err: any) => {
            pushConnectionDiag({
              t: Date.now(),
              tokenId,
              kind: "ws.resp.err",
              cmd,
              ms: Date.now() - startedAt,
              code: err?.code ?? null,
              err: safeDiagPreview(String(err?.message || err), 300),
            });
            throw err;
          },
        );
      };

      // 8. 设置连接状态（带会话ID）
      wsConnections.value[tokenId] = {
        client: wsClient,
        status: "connecting",
        tokenId,
        wsUrl,
        actualToken,
        sessionId: currentSessionId,
        connectedAt: null,
        lastMessage: null,
        lastError: null,
        reconnectAttempts: 0,
        randomSeedSynced: false,
        lastRandomSeedSource: null,
        lastRandomSeed: null,
        autoRefresh: options.autoRefresh !== false,
      };

      if (options.monitorTimeout !== false) {
        const connectionTimeoutMs = options.connectionTimeoutMs || 10000;
        wsConnections.value[tokenId].connectionTimeoutTimer = setTimeout(
          async () => {
            const connection = wsConnections.value[tokenId];
            if (!connection || connection.status !== "connecting") return;

            connection.connectionTimeoutTimer = undefined;
            connection.status = "error";
            connection.tokenRefreshInProgress = true;
            wsLogger.warn(`连接超时，尝试刷新Token [${tokenId}]`);

            try {
              const refreshed = await attemptTokenRefresh(tokenId, true);
              if (!refreshed) {
                await closeWebSocketConnectionAsync(tokenId);
              }
            } finally {
              connection.tokenRefreshInProgress = false;
            }
          },
          connectionTimeoutMs,
        );
      }

      // 9. 设置事件监听（增强版）
      wsClient.onConnect = () => {
        wsLogger.wsConnect(tokenId);
        if (wsConnections.value[tokenId]) {
          if (wsConnections.value[tokenId].connectionTimeoutTimer) {
            clearTimeout(wsConnections.value[tokenId].connectionTimeoutTimer);
            wsConnections.value[tokenId].connectionTimeoutTimer = undefined;
          }
          wsConnections.value[tokenId].status = "connected";
          wsConnections.value[tokenId].connectedAt = new Date().toISOString();
          wsConnections.value[tokenId].reconnectAttempts = 0;
          wsConnections.value[tokenId].randomSeedSynced = false;
          wsConnections.value[tokenId].lastRandomSeedSource = null;
          wsConnections.value[tokenId].lastRandomSeed = null;
        }
        updateCrossTabConnectionState(tokenId, "connected");
        releaseConnectionLock(tokenId, "connect");
        localStorage.removeItem("xyzw_chat_msg_list");
        try {
          // 首帧口径：有 per-token 覆盖（如蟠桃 mix）则用覆盖值，否则走 registry 默认（h5）
          wsClient.send("role_getroleinfo", roleInfoOverrides.value[tokenId] ?? {});
        } catch (error) {
          wsLogger.warn(`初始化角色信息请求失败 [${tokenId}]`, error);
        }
      };

      wsClient.onDisconnect = async (event) => {
        const reason = event.code === 1006 ? "异常断开" : event.reason || "";
        wsLogger.wsDisconnect(tokenId, reason);
        if (wsConnections.value[tokenId]) {
          const conn = wsConnections.value[tokenId];
          if (conn.connectionTimeoutTimer) {
            clearTimeout(conn.connectionTimeoutTimer);
            conn.connectionTimeoutTimer = undefined;
          }
          conn.status = "disconnected";
          conn.randomSeedSynced = false;

          // 如果连接异常断开(1006)且从未连接成功(握手失败)，尝试刷新Token
          // connectedAt 为 null 表示 socket.onopen 还没触发就断开了，通常意味着握手失败（如403 Forbidden）
          if (
            event.code === 1006 &&
            !conn.connectedAt &&
            !conn.tokenRefreshInProgress &&
            conn.autoRefresh !== false
          ) {
            wsLogger.warn(`检测到握手失败(1006)，尝试刷新Token [${tokenId}]`);
            // 强制刷新并重连
            conn.tokenRefreshInProgress = true;
            try {
              await attemptTokenRefresh(tokenId, true);
            } finally {
              conn.tokenRefreshInProgress = false;
            }
          }
        }
        updateCrossTabConnectionState(tokenId, "disconnected");
      };

      wsClient.onError = (error) => {
        wsLogger.wsError(tokenId, error);
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "error";
          wsConnections.value[tokenId].lastError = {
            timestamp: new Date().toISOString(),
            error: error.toString(),
            url: wsUrl,
          };
        }
        releaseConnectionLock(tokenId, "connect");
      };

      // 10. 设置消息监听
      wsClient.setMessageListener((message: ProtoMsg) => {
        const cmd = message?.cmd || "unknown";
        wsLogger.wsMessage(tokenId, cmd, true);

        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].lastMessage = {
            timestamp: new Date().toISOString(),
            data: message,
            cmd: message?.cmd,
          };
          handleGameMessage(tokenId, message, wsClient);
        }
      });

      // 11. 初始化连接
      wsClient.init();

      wsLogger.verbose(`WebSocket客户端创建成功: ${tokenId}`);
      return wsClient;
    } catch (error) {
      wsLogger.error(`创建连接失败 [${tokenId}]:`, error);
      updateCrossTabConnectionState(tokenId, "disconnected");
      releaseConnectionLock(tokenId, "connect");
      return null;
    }
  };

  // 异步版本的关闭连接（优雅关闭）
  const closeWebSocketConnectionAsync = async (tokenId: string) => {
    const lockAcquired = await acquireConnectionLock(tokenId, "disconnect");
    if (!lockAcquired) {
      wsLogger.warn(`无法获取断开连接锁: ${tokenId}`);
      return;
    }

    try {
      const connection = wsConnections.value[tokenId];
      if (connection && connection.client) {
        wsLogger.debug(`开始优雅关闭连接: ${tokenId}`);

        if (connection.connectionTimeoutTimer) {
          clearTimeout(connection.connectionTimeoutTimer);
          connection.connectionTimeoutTimer = undefined;
        }

        connection.status = "disconnecting";
        updateCrossTabConnectionState(tokenId, "disconnecting");

        connection.client.disconnect();

        // 等待连接完全关闭
        await new Promise((resolve) => {
          const checkDisconnected = () => {
            if (!connection.client.connected) {
              resolve();
            } else {
              setTimeout(checkDisconnected, 100);
            }
          };
          setTimeout(resolve, 5000); // 最多等待5秒
          checkDisconnected();
        });

        delete wsConnections.value[tokenId];
        updateCrossTabConnectionState(tokenId, "disconnected");
        wsLogger.info(`连接已优雅关闭: ${tokenId}`);
      }
    } catch (error) {
      wsLogger.error(`关闭连接失败 [${tokenId}]:`, error);
    } finally {
      releaseConnectionLock(tokenId, "disconnect");
    }
  };

  // 同步版本的关闭连接（保持向后兼容）
  /**
   * 设置/清除 per-token role_getroleinfo 首帧口径覆盖（蟠桃 mix 口径专用，2026-11-01）。
   * params=null 表示清除。覆盖只在 onConnect 首帧生效；closeWebSocketConnection 自动清除。
   */
  const setRoleInfoOverride = (
    tokenId: string,
    params: Record<string, unknown> | null,
  ) => {
    if (params) {
      roleInfoOverrides.value[tokenId] = params;
    } else {
      delete roleInfoOverrides.value[tokenId];
    }
  };

  const closeWebSocketConnection = (tokenId: string) => {
    // 连接关闭即清除口径覆盖：避免串到该 token 之后的其他用途连接（如批量日常 h5）
    if (roleInfoOverrides.value[tokenId]) {
      delete roleInfoOverrides.value[tokenId];
    }
    return closeWebSocketConnectionAsync(tokenId).catch((error) => {
      wsLogger.error(`关闭连接异步操作失败 [${tokenId}]:`, error);
    });
  };

  const getWebSocketStatus = (tokenId: string) => {
    return wsConnections.value[tokenId]?.status || "disconnected";
  };

  // 获取WebSocket客户端
  const getWebSocketClient = (tokenId: string) => {
    return wsConnections.value[tokenId]?.client || null;
  };

  // 设置消息监听器
  const setMessageListener = (listener: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setMessageListener(listener);
      }
    }
  };

  // 设置是否显示消息
  const setShowMsg = (show: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setShowMsg(show);
      }
    }
  };

  // 发送消息到WebSocket
  const sendMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      wsLogger.error(`WebSocket未连接，无法发送消息 [${tokenId}]`);
      return false;
    }

    try {
      const client = connection.client;
      if (!client) {
        wsLogger.error(`WebSocket客户端不存在 [${tokenId}]`);
        return false;
      }

      client.send(cmd, params, options);
      wsLogger.wsMessage(tokenId, cmd, false);

      return true;
    } catch (error) {
      wsLogger.error(`发送失败 [${tokenId}] ${cmd}:`, error.message);
      return false;
    }
  };

  // Promise版发送消息
  const sendMessageWithPromise = async (
    tokenId: string,
    cmd: string,
    params = {},
    timeout = 5000,
  ) => {
    // 为战斗相关命令自动注入 battleVersion
    const battleCommands = [
      "fight_startareaarena",
      "fight_startpvp",
      "fight_starttower",
      "fight_startboss",
      "fight_startlegionboss",
      "fight_startdungeon",
      "fight_level",
    ];
    if (battleCommands.includes(cmd)) {
      const battleVersion = gameData.value.battleVersion;
      params = { battleVersion, ...params };
      wsLogger.info(
        `⚔️ [战斗命令] 注入 battleVersion: ${battleVersion} [${cmd}]`,
      );
    }

    let retryCount = 0;
    let rateLimitStartedAt = 0; // 本轮限流等待的起点（15 分钟上限 + 日志展示已等多久）
    let lastDeadConnNotifyAt = 0; // 限流恢复中连接死亡时的上次通报时刻（60s 节流）

    while (true) {
      // 每轮重新取连接：用户换 IP 重建后要拿到新的 client，不能缓存旧的
      const connection = wsConnections.value[tokenId];
      const client = connection?.client;
      if (!connection || connection.status !== "connected" || !client) {
        if (retryCount === 0) {
          return Promise.reject(new Error(`WebSocket未连接 [${tokenId}]`));
        }
        // 限流恢复中连接正在重建：继续等，但受 15 分钟总上限约束
        // （master 2026-11-03 晚口径：游戏内限流冷却最长不超过 15 分钟——爬塔冷却
        //   极长但也在 15 分钟内；无人值守重试最多 15 分钟，到点放弃该命令按失败处理。
        // 🔴 此路径历史上曾因「cap 只在下方 catch 里」形成无限静默循环
        //    （2026-10-04 蟠桃 19 分钟零日志事故根因）——现两路径共用同一截止时刻，
        //    60s 节流通报弹窗保证等待期间有迹可循。）
        if (
          rateLimitStartedAt &&
          Date.now() - rateLimitStartedAt >= RATE_LIMIT_MAX_WAIT_MS
        ) {
          clearRateLimitPause();
          wsLogger.error(
            `🚦 [限流] ${cmd} [${tokenId}] 限流重试已超过 15 分钟仍未恢复，强制放弃该命令`,
          );
          throw rateLimitTimeoutError();
        }
        if (Date.now() - (lastDeadConnNotifyAt ?? 0) >= 60_000) {
          lastDeadConnNotifyAt = Date.now();
          notifyRateLimit({
            tokenId,
            tokenName: gameTokens.value.find((t) => t.id === tokenId)?.name,
            cmd,
            retryCount,
            code: "conn-lost",
          });
          wsLogger.warn(
            `🚦 [限流] ${cmd} [${tokenId}] 限流恢复等待中连接已断开，持续等待重建（已等 ${Math.round((Date.now() - (rateLimitStartedAt || Date.now())) / 1000)}s / 上限 15min）`,
          );
        }
        const reason = await waitNextRateLimitRetry();
        if (reason === "abort") throw rateLimitAbortError();
        continue;
      }

      try {
        const result = await client.sendWithPromise(cmd, params, timeout);

        // 服务器有时把限流码放在正常响应体里（如 fight_startpvp 的 {code:400340}）
        // → 也统一按限流处理（走下方 catch 的同一套逻辑）
        if (isRateLimitError(result)) {
          const rateLimitErr: any = new Error(
            `服务器限流（响应码 ${result?.code ?? "未知"}）`,
          );
          rateLimitErr.code = result?.code;
          throw rateLimitErr;
        }

        // 特殊日志：fight_starttower 响应
        if (cmd === "fight_starttower") {
          wsLogger.info(`🗼 [咸将塔] 收到爬塔响应 [${tokenId}]:`, result);
        }

        // 重试成功（或本就成功）→ 自动关窗
        clearRateLimitPause();
        return result;
      } catch (error: any) {
        // 服务器限流（400340 / 200400 操作太快 / 400312 / 429…）：
        // 立即弹【全局唯一】限流窗提示换 IP，按可调间隔（默认 60s）重试直到成功
        if (!isRateLimitError(error)) {
          // 特殊日志：fight_starttower 错误
          if (cmd === "fight_starttower") {
            wsLogger.error(
              `🗼 [咸将塔] 爬塔请求失败 [${tokenId}]:`,
              error.message,
            );
          }
          return Promise.reject(error);
        }

        retryCount++;
        if (!rateLimitStartedAt) {
          rateLimitStartedAt = Date.now();
        }

        // 15 分钟总上限（master 2026-11-03 晚口径）：游戏内冷却最长不超 15 分钟，
        // 到点放弃该命令按失败处理（无人值守不空转）
        if (Date.now() - rateLimitStartedAt >= RATE_LIMIT_MAX_WAIT_MS) {
          clearRateLimitPause();
          wsLogger.error(
            `🚦 [限流] ${cmd} [${tokenId}] 连续限流已超过 15 分钟，强制放弃该命令`,
          );
          throw rateLimitTimeoutError();
        }

        const code = error?.code ?? error?.errorCode ?? null;
        notifyRateLimit({
          tokenId,
          tokenName: gameTokens.value.find((t) => t.id === tokenId)?.name,
          cmd,
          retryCount,
          code: code ?? rateLimitPauseInfo.value?.code ?? null,
        });
        // 间隔加 ±10% 抖动：多线程同时撞限流时避免同一瞬间集体重试（波状冲击）
        const delayMs = Math.round(
          getRateLimitRetryMs() * (0.9 + Math.random() * 0.2),
        );
        wsLogger.warn(
          `🚦 [限流] 请求触发服务器限流 [${tokenId}] ${cmd}（${code ?? "未知码"}），弹窗提示换 IP，${
            Math.round(delayMs / 1000)
          } 秒后重试（第 ${retryCount} 次）`,
        );

        const reason = await waitNextRateLimitRetry(delayMs);
        if (reason === "abort") throw rateLimitAbortError();
      }
    }
  };

  // 发送心跳消息
  const sendHeartbeat = (tokenId: string) => {
    return sendMessage(tokenId, "heart_beat");
  };

  // 发送获取角色信息请求（异步处理）
  const sendGetRoleInfo = async (
    tokenId: string,
    params = {},
    retryCount = 0,
  ) => {
    try {
      // 增加超时时间到15秒，并添加重试机制
      const timeout = 15000;
      const roleInfo = await sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        params,
        timeout,
      );

      // 手动更新游戏数据（因为响应可能不会自动触发消息处理）
      if (roleInfo) {
        gameData.value.roleInfo = roleInfo;
        gameData.value.lastUpdated = new Date().toISOString();
        gameLogger.verbose("角色信息已通过 Promise 更新");
      }

      return roleInfo;
    } catch (error) {
      gameLogger.error(`获取角色信息失败 [${tokenId}]:`, error.message);

      // 重试机制：最多重试2次，每次间隔1秒
      if (retryCount < 2) {
        gameLogger.info(
          `正在重试获取角色信息 [${tokenId}]，重试次数: ${retryCount + 1}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return sendGetRoleInfo(tokenId, params, retryCount + 1);
      }

      throw error;
    }
  };

  // 发送获取数据版本请求
  const sendGetDataBundleVersion = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "system_getdatabundlever", params);
  };

  // 发送签到请求
  const sendSignIn = (tokenId: string) => {
    return sendMessageWithPromise(tokenId, "system_signinreward");
  };

  // 发送领取日常任务奖励
  const sendClaimDailyReward = (tokenId: string, rewardId = 0) => {
    return sendMessageWithPromise(tokenId, "task_claimdailyreward", {
      rewardId,
    });
  };

  // 发送获取队伍信息
  const sendGetTeamInfo = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "presetteam_getinfo", params);
  };

  //发送消息到世界
  const sendMessageToWorld = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", {
      channel: 1,
      emojiId: 0,
      extra: null,
      msg: message,
      msgType: 1,
    });
  };
  //发送消息到俱乐部
  const sendMessageToLegion = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", {
      channel: 2,
      emojiId: 0,
      extra: null,
      msg: message,
      msgType: 1,
    });
  };

  // 发送自定义游戏消息
  const sendGameMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    if (options.usePromise) {
      return sendMessageWithPromise(tokenId, cmd, params, options.timeout);
    } else {
      return sendMessage(tokenId, cmd, params, options);
    }
  };

  // 获取当前塔层数
  const getCurrentTowerLevel = () => {
    try {
      // 从游戏数据中获取塔信息
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        gameLogger.warn("角色信息不存在");
        return null;
      }

      const tower = roleInfo.role.tower;
      if (!tower) {
        gameLogger.warn("塔信息不存在");
        return null;
      }

      // 可能的塔层数字段（根据实际数据结构调整）
      const level =
        tower.level || tower.currentLevel || tower.floor || tower.stage;

      // 当前塔层数
      return level;
    } catch (error) {
      gameLogger.error("获取塔层数失败:", error);
      return null;
    }
  };

  // 获取详细塔信息
  const getTowerInfo = () => {
    try {
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        return null;
      }

      return roleInfo.role.tower || null;
    } catch (error) {
      gameLogger.error("获取塔信息失败:", error);
      return null;
    }
  };

  // 工具方法
  const exportTokens = () => {
    return {
      tokens: gameTokens.value,
      exportedAt: new Date().toISOString(),
      version: "2.0",
    };
  };

  const importTokens = (data: any) => {
    try {
      if (data.tokens && Array.isArray(data.tokens)) {
        gameTokens.value = data.tokens;
        return {
          success: true,
          message: `成功导入 ${data.tokens.length} 个Token`,
        };
      } else {
        return { success: false, message: "导入数据格式错误" };
      }
    } catch (error) {
      return { success: false, message: "导入失败：" + error.message };
    }
  };

  const clearAllTokens = async () => {
    // 关闭所有WebSocket连接
    Object.keys(wsConnections.value).forEach((tokenId) => {
      closeWebSocketConnection(tokenId);
    });

    gameTokens.value = [];
    selectedTokenId.value = null;

    // 清空IndexedDB
    await clearAll();
  };

  const cleanExpiredTokens = async () => {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // 找出需要清理的token
    const tokensToRemove = gameTokens.value.filter((token) => {
      // URL和bin文件导入的token设为长期有效，不会过期
      // 升级为长期有效的token也不会过期
      if (
        token.importMethod === "url" ||
        token.importMethod === "bin" ||
        token.importMethod === "wxQrcode" ||
        token.importMethod === "mobile" ||
        token.upgradedToPermanent
      ) {
        return false;
      }
      // 手动导入的token按原逻辑处理（24小时过期）
      const lastUsed = new Date(token.lastUsed || token.createdAt);
      return lastUsed <= oneDayAgo;
    });

    const cleanedCount = tokensToRemove.length;

    // 逐个删除，触发清理逻辑（WebSocket断开、IndexedDB删除等）
    for (const token of tokensToRemove) {
      await removeToken(token.id);
    }

    return cleanedCount;
  };

  /**
   * 按稳定键（serverId:roleId）合并重复 token（master 2026-10-07）。
   * 修复前的导入链按 token id（bin 内容 MD5）查重，同角色重导后会留下多条记录；
   * 本方法每组保留一条、删除其余。
   *
   * 保留策略：**最早创建**的那条——蟠桃勾选/俱乐部缓存等外部配置按 token id 记录，
   * 大概率挂在最早的 id 上，保留它可让悬空引用最少；若保留记录在 IndexedDB 没有
   * BIN（键=token.id），用被删记录的 BIN 补缺（不覆盖已有），保证刷新链路可用。
   *
   * @returns 删除的重复记录数
   */
  const dedupeByStableKey = async () => {
    const groups = new Map<string, TokenData[]>();
    for (const t of gameTokens.value) {
      const k = getStableTokenKey(t.serverId, t.roleId);
      if (!k) continue; // 缺稳定键的记录不动（无法判定是否同角色）
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(t);
    }

    const toRemove: TokenData[] = [];
    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      const sorted = [...list].sort(
        (a, b) =>
          new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime(),
      );
      const keep = sorted[0];
      toRemove.push(...sorted.slice(1));

      // BIN 补缺：保留记录没有 BIN 而被删记录有 → 拷贝过去（不覆盖已有）
      try {
        const keepBuf = await getArrayBuffer(keep.id);
        if (!keepBuf) {
          for (const dup of sorted.slice(1)) {
            const dupBuf = await getArrayBuffer(dup.id);
            if (dupBuf) {
              await storeArrayBuffer(keep.id, dupBuf);
              break;
            }
          }
        }
      } catch (e) {
        console.warn("[dedupe] BIN 补缺失败（不影响去重）", e);
      }
    }

    for (const t of toRemove) {
      await removeToken(t.id);
    }
    return toRemove.length;
  };

  // 将现有token升级为长期有效
  const upgradeTokenToPermanent = (tokenId: string) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (
      token &&
      !token.upgradedToPermanent &&
      token.importMethod !== "url" &&
      token.importMethod !== "bin" &&
      token.importMethod !== "wxQrcode" &&
      token.importMethod !== "mobile"
    ) {
      updateToken(tokenId, {
        upgradedToPermanent: true,
        upgradedAt: new Date().toISOString(),
      });
      return true;
    }
    return false;
  };

  // 连接唯一性验证和监控
  const validateConnectionUniqueness = (tokenId: string) => {
    const connections = Object.values(wsConnections.value).filter(
      (conn) =>
        conn.tokenId === tokenId &&
        (conn.status === "connecting" || conn.status === "connected"),
    );

    if (connections.length > 1) {
      wsLogger.warn(
        `检测到重复连接: ${tokenId}, 连接数: ${connections.length}`,
      );
      // 保留最新的连接，关闭旧连接
      const sortedConnections = connections.sort(
        (a, b) => new Date(b.connectedAt || 0) - new Date(a.connectedAt || 0),
      );

      for (let i = 1; i < sortedConnections.length; i++) {
        const oldConnection = sortedConnections[i];
        wsLogger.debug(`关闭重复连接: ${tokenId}`);
        closeWebSocketConnectionAsync(oldConnection.tokenId);
      }

      return false; // 检测到重复连接
    }

    return true; // 连接唯一
  };

  // 连接监控和清理
  const connectionMonitor = {
    // 定期检查连接状态
    startMonitoring: () => {
      setInterval(() => {
        const now = Date.now();

        // 检查连接超时（超过30秒未活动）
        Object.entries(wsConnections.value).forEach(([tokenId, connection]) => {
          const lastActivity =
            connection.lastMessage?.timestamp || connection.connectedAt;
          if (lastActivity) {
            const timeSinceActivity = now - new Date(lastActivity).getTime();
            if (
              timeSinceActivity > 30000 &&
              connection.status === "connected"
            ) {
              wsLogger.warn(`检测到连接可能已断开: ${tokenId}`);
              // 发送心跳检测
              if (connection.client) {
                connection.client.sendHeartbeat();
              }
            }
          }
        });

        // 清理过期的连接锁（超过10分钟）
        Object.entries(connectionLocks.value).forEach(([tokenId, lock]) => {
          if (now - lock.timestamp > 600000) {
            delete connectionLocks.value[tokenId];
            wsLogger.debug(`清理过期连接锁: ${tokenId}`);
          }
        });

        // 清理过期的跨标签页状态（超过5分钟）
        Object.entries(activeConnections.value).forEach(([tokenId, state]) => {
          if (now - state.timestamp > 300000) {
            wsLogger.debug(`清理过期跨标签页状态: ${tokenId}`);
            delete activeConnections.value[tokenId];
            localStorage.removeItem(`ws_connection_${tokenId}`);
          }
        });
      }, 10000); // 每10秒检查一次
    },

    // 获取连接统计信息
    getStats: () => {
      const duplicateTokens: string[] = [];
      const stats = {
        totalConnections: Object.keys(wsConnections.value).length,
        connectedCount: 0,
        connectingCount: 0,
        disconnectedCount: 0,
        errorCount: 0,
        duplicateTokens,
        activeLocks: Object.keys(connectionLocks.value).length,
        crossTabStates: Object.keys(activeConnections.value).length,
      };

      // 统计连接状态
      const tokenCounts = new Map();
      Object.values(wsConnections.value).forEach((connection) => {
        stats[connection.status + "Count"]++;

        // 检测重复token
        const count = tokenCounts.get(connection.tokenId) || 0;
        tokenCounts.set(connection.tokenId, count + 1);

        if (count > 0) {
          stats.duplicateTokens.push(connection.tokenId);
        }
      });

      return stats;
    },

    // 强制清理所有连接
    forceCleanup: async () => {
      wsLogger.info("开始强制清理所有连接...");

      const cleanupPromises = Object.keys(wsConnections.value).map((tokenId) =>
        closeWebSocketConnectionAsync(tokenId),
      );

      await Promise.all(cleanupPromises);

      // TODO:
      // 清理所有锁和状态
      // connectionLocks.value.clear()
      // activeConnections.value.clear()

      // 清理localStorage中的跨标签页状态
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith("ws_connection_")) {
          localStorage.removeItem(key);
        }
      });

      wsLogger.info("强制清理完成");
    },
  };

  // 监听localStorage变化（跨标签页通信）
  const setupCrossTabListener = () => {
    window.addEventListener("storage", (event) => {
      if (event.key?.startsWith("ws_connection_")) {
        const tokenId = event.key.replace("ws_connection_", "");
        wsLogger.debug(
          `检测到跨标签页连接状态变化: ${tokenId}`,
          event.newValue,
        );

        // 如果其他标签页建立了连接，考虑关闭本标签页的连接
        if (event.newValue) {
          try {
            const newState = JSON.parse(event.newValue);
            const localConnection = wsConnections.value[tokenId];

            if (
              newState.action === "connected" &&
              newState.sessionId !== currentSessionId &&
              localConnection?.status === "connected"
            ) {
              wsLogger.info(
                `检测到其他标签页已连接同一token，关闭本地连接: ${tokenId}`,
              );
              closeWebSocketConnectionAsync(tokenId);
            }
          } catch (error) {
            wsLogger.warn("解析跨标签页状态失败:", error);
          }
        }
      }
    });
  };

  // 初始化
  const initTokenStore = () => {
    // // 恢复数据
    // const savedTokens = localStorage.getItem('gameTokens')
    // const savedSelectedId = localStorage.getItem('selectedTokenId')

    // if (savedTokens) {
    //   try {
    //     gameTokens.value = JSON.parse(savedTokens)
    //   } catch (error) {
    //     tokenLogger.error('解析Token数据失败:', error.message)
    //     gameTokens.value = []
    //   }
    // }

    // if (savedSelectedId) {
    //   selectedTokenId.value = savedSelectedId
    // }

    // 清理过期token
    cleanExpiredTokens();
    // 启动连接监控
    connectionMonitor.startMonitoring();

    // 设置跨标签页监听
    setupCrossTabListener();

    // 🔴 本地 authuser 限流器回调已删（master 2026-11-03 口径：让服务器来限），
    // 刷新限流等待统一在 attemptTokenRefreshWithResult 内处理（弹窗 + 可调间隔重试）。

    tokenLogger.info("Token Store 初始化完成，连接监控已启动");
  };
  const setBattleVersion = (version: number | null) => {
    gameData.value.battleVersion = version;
    gameData.value.lastUpdated = new Date().toISOString();
  };

  const getBattleVersion = () => {
    return gameData.value.battleVersion;
  };

  // =====================
  // Token分组管理方法
  // =====================

  const getTokenGroupKey = (tokenId: string) => {
    const token = gameTokens.value.find((item) => item.id === tokenId);
    return token ? getStableTokenKey(token.serverId, token.roleId) : null;
  };

  /**
   * 创建新的分组
   */
  const createTokenGroup = (name: string, color: string = "#1677ff") => {
    const group: TokenGroup = {
      id: "group_" + Date.now() + Math.random().toString(36).slice(2),
      name,
      color,
      tokenKeys: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    tokenGroups.value.push(group);
    return group;
  };

  /**
   * 删除分组
   */
  const deleteTokenGroup = (groupId: string) => {
    const index = tokenGroups.value.findIndex((g) => g.id === groupId);
    if (index !== -1) {
      tokenGroups.value.splice(index, 1);
    }
  };

  /**
   * 更新分组信息
   */
  const updateTokenGroup = (groupId: string, updates: Partial<TokenGroup>) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group) {
      Object.assign(group, updates, {
        updatedAt: new Date().toISOString(),
      });
    }
  };

  /**
   * 添加token到分组
   */
  const addTokenToGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    const tokenKey = getTokenGroupKey(tokenId);

    if (!group || !tokenKey) return false;

    const tokenKeys = group.tokenKeys || (group.tokenKeys = []);
    if (!tokenKeys.includes(tokenKey)) {
      group.tokenKeys.push(tokenKey);
      group.updatedAt = new Date().toISOString();
    }

    return true;
  };

  /**
   * 从分组移除token
   */
  const removeTokenFromGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    const tokenKey = getTokenGroupKey(tokenId);

    if (!group || !tokenKey) return false;

    const index = (group.tokenKeys || []).indexOf(tokenKey);
    if (index !== -1) {
      group.tokenKeys.splice(index, 1);
      group.updatedAt = new Date().toISOString();
    }

    return true;
  };

  /**
   * 获取token所属的分组
   */
  const getTokenGroups = (tokenId: string): TokenGroup[] => {
    const tokenKey = getTokenGroupKey(tokenId);
    if (!tokenKey) return [];

    return tokenGroups.value.filter((g) =>
      (g.tokenKeys || []).includes(tokenKey),
    );
  };

  /**
   * 获取分组中的当前token ID列表
   */
  const getGroupTokenIds = (groupId: string): string[] => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (!group) return [];

    const tokenKeys = group.tokenKeys || [];
    const matchedTokenKeys = new Set<string>();
    const tokenIds: string[] = [];

    gameTokens.value.forEach((token) => {
      const tokenKey = getStableTokenKey(token.serverId, token.roleId);
      if (
        tokenKey &&
        tokenKeys.includes(tokenKey) &&
        !matchedTokenKeys.has(tokenKey)
      ) {
        matchedTokenKeys.add(tokenKey);
        tokenIds.push(token.id);
      }
    });

    return tokenIds;
  };

  /**
   * 获取分组中有效的（存在于gameTokens中的）token ID
   */
  const getValidGroupTokenIds = (groupId: string): string[] => {
    return getGroupTokenIds(groupId);
  };

  /**
   * 移除不存在的token从所有分组
   */
  const cleanupInvalidTokens = () => {
    const validTokenKeys = new Set(
      gameTokens.value
        .map((token) => getStableTokenKey(token.serverId, token.roleId))
        .filter((key): key is string => key !== null),
    );

    tokenGroups.value.forEach((group) => {
      group.tokenKeys = (group.tokenKeys || []).filter((key) =>
        validTokenKeys.has(key),
      );
    });
  };

  return {
    // 状态
    gameTokens,
    selectedTokenId,
    wsConnections,
    gameData,

    // 连接诊断（录制开关 + 导出）
    connectionDiagnosticsEnabled,
    getConnectionDiagnostics: () => connectionDiagnostics.slice(),
    clearConnectionDiagnostics: () => {
      connectionDiagnostics.length = 0;
    },

    // 计算属性
    hasTokens,
    selectedToken,
    selectedTokenRoleInfo,

    // Token管理方法
    addToken,
    updateToken,
    removeToken,
    selectToken,
    attemptTokenRefresh,
    attemptTokenRefreshWithResult,
    ensureTokenAvailable,

    // Base64解析方法
    parseBase64Token,
    importBase64Token,

    // WebSocket方法
    createWebSocketConnection,
    setRoleInfoOverride,
    closeWebSocketConnection,
    getWebSocketStatus,
    getWebSocketClient,
    sendMessage,
    sendMessageWithPromise,
    setMessageListener,
    setShowMsg,
    sendHeartbeat,
    sendGetRoleInfo,
    sendGetDataBundleVersion,
    sendSignIn,
    sendClaimDailyReward,
    sendGetTeamInfo,
    sendGameMessage,

    // 工具方法
    exportTokens,
    importTokens,
    clearAllTokens,
    cleanExpiredTokens,
    dedupeByStableKey,
    upgradeTokenToPermanent,
    initTokenStore,

    //游戏内发送消息方法
    sendMessageToLegion,
    sendMessageToWorld,

    // 塔信息方法
    getCurrentTowerLevel,
    getTowerInfo,

    // battleVersion
    setBattleVersion,
    getBattleVersion,

    // 调试工具方法
    validateToken,
    debugToken: (tokenString: string) => {
      console.log("🔍 Token调试信息:");
      console.log("原始Token:", tokenString);
      const parseResult = parseBase64Token(tokenString);
      console.log("解析结果:", parseResult);
      if (parseResult.success) {
        console.log("实际Token:", parseResult.data.actualToken);
        console.log(
          "Token有效性:",
          validateToken(parseResult.data.actualToken),
        );
      }
      return parseResult;
    },

    // 连接管理增强功能
    validateConnectionUniqueness,
    connectionMonitor,
    currentSessionId: () => currentSessionId,

    // 会话初始化去重（role_getroleinfo 每连接只发一次，见 sessionInitClients 注释）
    isSessionInited,
    markSessionInited,

    // Token分组管理方法
    tokenGroups,
    createTokenGroup,
    deleteTokenGroup,
    updateTokenGroup,
    addTokenToGroup,
    removeTokenFromGroup,
    getTokenGroups,
    getGroupTokenIds,
    getValidGroupTokenIds,
    cleanupInvalidTokens,

    // 统一限流控制（UI 层订阅 rateLimitPauseInfo 弹窗提示用户换 IP）
    // resumeAfterRateLimit：用户点「已换 IP，立即重试」→ 刷 token + 错峰重建 WS + 分批唤醒等待者（命令级 + Token 刷新）
    // abortRateLimitRetry：任务停止 / 页面卸载 → 终止等待中的重试
    // abandonRateLimitRetry：用户点弹窗「放弃」→ 终止本次限流等待
    rateLimitPauseInfo,
    resumeAfterRateLimit,
    abortRateLimitRetry,
    abandonRateLimitRetry,
    clearRateLimitPause,

    // 开发者工具
    devTools: {
      getConnectionStats: () => connectionMonitor.getStats(),
      forceCleanup: () => connectionMonitor.forceCleanup(),
      showConnectionLocks: () => Object.keys(connectionLocks.value),
      showCrossTabStates: () => Object.keys(activeConnections.value),
      testDuplicateConnection: (tokenId: string) => {
        // 降噪
        const token = gameTokens.value.find((t) => t.id === tokenId);
        if (token) {
          // 故意创建第二个连接进行测试
          createWebSocketConnection(tokenId + "_test", token.token);
        }
      },
    },
  };
});

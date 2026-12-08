/**
 * 盐场连接前 Token 强刷器 —— 对齐批量页模式（master 2026-12-08 指令）
 *
 * 🔴 背景：role token 分钟级过期。盐场旧链路（connectionManager.ensureConnection →
 * tokenStore.ensureTokenAvailable）被 shouldRefreshTokenOnDemand 挡住 ——
 * token 字段「有值」（哪怕早已过期）就判定可用、跳过刷新 ⇒ 盐场探测每个 role
 * 拿着旧 token 建连必失败，白吃一轮 15s 握手超时 + 2s 重连。
 * 批量页（BatchDailyTasks.vue）的模式是：建连前用 attemptTokenRefreshWithResult
 * **强制刷新**（不看 token 字段有没有值）+ 60s 窗口内复用 + 同 token 并发去重。
 * 本模块把同款模式抽成独立小模块，供盐场编排层（tasksSaltField.js）使用。
 *
 * 刷新失败语义：attemptTokenRefreshWithResult 内部已吸收限流等待（弹窗 + 可调间隔
 * 重试 + 15 分钟上限），能返回的失败均为判死类 → 直接抛错交上层处理
 * （probeWithRetry 按 classifySaltFieldError 分类退避；消息含「限流」会归 rate-limit）。
 * 无刷新来源（手动导入等）的 token 不强刷，维持旧行为直接建连。
 *
 * 本文件是 test-reachable（test/saltfieldTokenRefresh.test.js 直跑），
 * 内部只用相对导入，不要引 @/ 别名。
 */
import { hasRefreshSource } from "./tokenRefreshPolicy.js";

/** 与批量页 BATCH_TOKEN_REUSE_WINDOW_MS 同口径：60s 内复用最近刷新结果 */
export const SALTFIELD_TOKEN_REUSE_WINDOW_MS = 60 * 1000;

/** 兼容 ref / 裸数组 */
const toArray = (v) => (Array.isArray(v) ? v : v?.value || []);

/**
 * @param {object} deps
 * @param {object} deps.tokenStore - Pinia store（读 gameTokens / attemptTokenRefreshWithResult）
 * @param {function} [deps.addLog] - 日志（{time,message,type}）
 * @param {function} [deps.isStopped] - 返回 true 时拒绝刷新（手动停止）
 * @param {function} [deps.attemptRefresh] - 测试注入点；默认 attemptTokenRefreshWithResult(tokenId, false, {ignoreCooldown:true})
 */
export function createSaltfieldTokenRefresher({
  tokenStore,
  addLog,
  isStopped = null,
  attemptRefresh = null,
} = {}) {
  const log = (text, type = "info") =>
    addLog?.({ time: new Date().toLocaleTimeString(), message: text, type });

  /** tokenId -> 最近一次强刷成功时刻（60s 窗口复用） */
  const lastRefreshAt = new Map();
  /** tokenId -> in-flight 刷新 promise（同 token 并发去重） */
  const pending = new Map();

  const stopped = () => (typeof isStopped === "function" ? !!isStopped() : false);

  const doAttemptRefresh =
    attemptRefresh ||
    ((tokenId) =>
      tokenStore.attemptTokenRefreshWithResult(tokenId, false, {
        ignoreCooldown: true,
      }));

  /**
   * 强刷一次（外层不循环重试 —— attemptTokenRefreshWithResult 内部已吸收限流等待，
   * 能返回的失败均为判死类，抛错交上层按分类处理）。
   */
  const refreshTokenUntilSettled = async (tokenId, reason) => {
    const result = await doAttemptRefresh(tokenId);
    if (result?.success) {
      lastRefreshAt.set(tokenId, Date.now());
      log(`${reason}：已拿到新 role token`, "success");
      return true;
    }
    const err = new Error(`${reason}失败: ${result?.reason || "未知原因"}`);
    err.code = "token-refresh-failed";
    throw err;
  };

  /**
   * 建连前刷新 Token（对齐批量页 refreshTokenBeforeBatchConnection）：
   *   ① 无刷新来源（手动导入等）→ 不强刷，维持旧行为（返回 false，不抛错）；
   *   ② 60s 窗口内刷过 → 复用（返回 false）；
   *   ③ 同 token 已在刷 → 等它完成后一并返回（并发去重，返回 true）；
   *   ④ 否则强刷（ignoreCooldown 绕过 10s 冷却；限流等待在 tokenStore 内部吸收）。
   *
   * @returns {Promise<boolean>} true = 本次真的刷了一份新 token
   */
  const refreshTokenBeforeConnection = async (tokenId) => {
    const gameToken = toArray(tokenStore?.gameTokens).find((t) => t.id === tokenId);
    if (!gameToken) return false;
    if (!hasRefreshSource(gameToken)) return false;
    if (stopped()) throw new Error("已手动停止（token 刷新阶段）");

    const now = Date.now();
    const last = lastRefreshAt.get(tokenId) || 0;
    if (now - last < SALTFIELD_TOKEN_REUSE_WINDOW_MS) {
      log(
        `Token ${Math.round((now - last) / 1000)}s 前刚刷新过（${Math.round(SALTFIELD_TOKEN_REUSE_WINDOW_MS / 1000)}s 窗口内），复用`,
        "info",
      );
      return false;
    }

    const pendingRefresh = pending.get(tokenId);
    if (pendingRefresh) {
      await pendingRefresh;
      return true;
    }

    const reason = "连接前强刷 token";
    const refreshPromise = refreshTokenUntilSettled(tokenId, reason).finally(() => {
      pending.delete(tokenId);
    });
    pending.set(tokenId, refreshPromise);
    await refreshPromise;
    return true;
  };

  /** 测试/诊断：内部状态快照 */
  const stateSnapshot = () => ({
    lastRefreshAt: new Map(lastRefreshAt),
    pending: new Map(pending),
  });

  return { refreshTokenBeforeConnection, stateSnapshot };
}

export default createSaltfieldTokenRefresher;

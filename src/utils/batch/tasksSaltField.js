/**
 * 自动盐场 · 编排层
 *
 * 执行单位是「队伍」（= 一个队长角色 = 一条主连接 + 一条战场连接）。
 * 为什么不是「俱乐部」或「账号」：roleMap 按「连接所属俱乐部」下发，
 * 一个连接只覆盖它自己俱乐部的成员，所以一支队伍必须有自己的连接。
 * 见 docs/saltfield-auto-ui-design.md §1.5 / §2。
 *
 * 本文件遵守项目既有的 createTasksXxx(deps) 契约，直接复用批量日常的
 * 连接排队、超时重连、日志、停止开关，不重复造轮子。
 */
import { LegionWarSession, buildLegionWarUrl } from "@/utils/legionWarSession";
import { classifySaltFieldError, detectCaptainPulled, getInviteReadiness, getTeamMemberCids, getUnsettledMembers } from "@/utils/legionWarState";
import { getStableTokenKey } from "@/utils/token";
import { createSaltfieldTokenRefresher } from "@/utils/saltfieldTokenRefresh";
import * as cfg from "@/utils/saltFieldConfig";

/** 战场连接槽位（与批量主连接的 maxActive 分开限流） */
export const battlefieldQueue = { active: 0 };

/**
 * 战场 state → 中文说明。
 * 用于「没发起邀请就放弃」的日志与失败原因（口径见 legionWarState.getInviteReadiness）：
 * 只有 watching 才可邀请，teamings/idle/combat/march/die 都拉不动。
 */
const INVITE_STATE_TEXT = {
  teaming: "已被其它队伍组走（teamings）",
  idle: "已登场（待机）",
  combat: "已登场（战斗中）",
  march: "已登场（行军中）",
  die: "已阵亡（待复活）",
  revive: "复活中",
  not_in_field: "不在本战场名单内",
  bad_cid: "cId 非法",
  unknown: "状态未知",
};

const describeInviteState = (s) => INVITE_STATE_TEXT[String(s)] || `${s}（非观战态）`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 兼容 ref / 裸数组 */
const toArray = (v) => (Array.isArray(v) ? v : v?.value || []);

/** 把 role_getroleinfo 的响应归一化成 role 对象（项目里存在 res.role 与 res 两种形态） */
function pickRole(resp) {
  return resp?.role || resp || null;
}

/** 把 role_getroleinfo 的主阵容转成 wire 需要的 Map<位置, 英雄ID> */
function toBattleTeamMap(battleTeam) {
  if (!battleTeam) return null;
  const map = new Map();
  for (const key of Object.keys(battleTeam)) {
    const slot = Number(key);
    const v = battleTeam[key];
    const heroId = Number(v && typeof v === "object" ? v.heroId : v);
    if (Number.isFinite(slot) && Number.isFinite(heroId) && heroId > 0) map.set(slot, heroId);
  }
  return map.size > 0 ? map : null;
}

/** 从 role 对象提取布阵三件套 */
function pickLineup(role) {
  const battleTeam = toBattleTeamMap(role?.battleTeam);
  const lordWeaponId = Number(role?.lordWeaponId ?? role?.lordWeapon?.id ?? 0);
  const petUId = role?.pet?.petUId || role?.petUId || "";
  return { battleTeam, lordWeaponId, petUId };
}

/** info.members（对象，key=roleId）→ 数组 */
function rosterToArray(members) {
  if (!members) return [];
  return Object.keys(members).map((roleId) => {
    const m = members[roleId] || {};
    return {
      roleId: Number(roleId),
      name: m.name || "",
      power: Number(m.power || 0),
      online: m.online,
    };
  });
}

/** 取某个 token 的主连接；返回该连接上的 role 对象 */
async function loadRoleInfo(tokenStore, tokenId) {
  const resp = await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, 8000);
  return pickRole(resp);
}

/** 取某个 token 所属俱乐部的信息（legion_getinfo 无参数，返回的就是调用者自己的俱乐部） */
async function loadOwnLegion(tokenStore, tokenId) {
  const resp = await tokenStore.sendMessageWithPromise(tokenId, "legion_getinfo", {}, 8000);
  return resp?.info || resp?.legionData || pickRole(resp) || null;
}

export function createTasksSaltField(deps) {
  const {
    tokens = null,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    connectionQueue,
    batchSettings = {},
    tokenStore,
    addLog,
    message,
    /** 战场 WS 帧录制钩子（页面注入）：(meta, {dir, cmd, ...}) => void */
    onWarFrame = null,
  } = deps;

  const settings = () => cfg.getSettings();
  const tokenList = () => toArray(tokens) || [];

  /** token 对象 → 稳定键 serverId:roleId */
  const tokenKeyOf = (t) => getStableTokenKey(t?.serverId, t?.roleId);

  /**
   * 按稳定键找 token：配置层存的是 serverId:roleId，运行时在这里反查
   * 当前 token id（token 重导/刷新后 id 会变，稳定键不会）。
   */
  const findTokenByKey = (key) =>
    tokenList().find((t) => tokenKeyOf(t) === String(key)) ||
    toArray(tokenStore?.gameTokens).find((t) => tokenKeyOf(t) === String(key)) ||
    null;

  /**
   * 取「最新」的 token 对象：优先读 tokenStore。
   * role token 生命周期很短，BIN 导入时不会预取，只在建立连接时按需刷新，
   * 所以传进来的旧引用上 token 字段可能还是空的。
   */
  const findFreshTokenByKey = (key) =>
    toArray(tokenStore?.gameTokens).find((t) => tokenKeyOf(t) === String(key)) ||
    findTokenByKey(key) ||
    null;

  const log = (text, type = "info") =>
    addLog?.({ time: new Date().toLocaleTimeString(), message: text, type });

  const tag = (team) => `[${team?.legionId ?? "?"} / ${team?.name || team?.leaderKey}]`;

  /* -------------------- 战场连接槽位 -------------------- */

  const waitBattlefieldSlot = async () => {
    const max = Math.max(1, Number(settings().maxActiveBattlefield) || 3);
    while (battlefieldQueue.active >= max) {
      await sleep(500);
    }
    battlefieldQueue.active++;
  };

  const releaseBattlefieldSlot = () => {
    if (battlefieldQueue.active > 0) battlefieldQueue.active--;
  };

  /* -------------------- 队长 token 并行预热（强刷版，对齐批量任务模式） -------------------- */

  /**
   * 连接前强刷器（master 2026-12-08 指令：盐场探测改为和批量任务一样的模式，
   * 先刷新 token 再操作）。
   *
   * 🔴 旧链路为什么失效：connectionManager.ensureConnection 建连前调的
   * tokenStore.ensureTokenAvailable 被 shouldRefreshTokenOnDemand 挡住 ——
   * token 字段「有值」（哪怕早已过期）就判定可用、跳过刷新 ⇒ role token 分钟级
   * 过期，探测/执行每个 role 拿旧 token 建连必失败，白吃一轮 15s 握手超时 + 2s 重连。
   * 批量页（BatchDailyTasks.vue）用的是 attemptTokenRefreshWithResult 强刷
   * （不看字段值）+ 60s 窗口复用 + 同 token 并发去重，这里对齐同款模式。
   */
  const tokenRefresher = createSaltfieldTokenRefresher({
    tokenStore,
    addLog,
    isStopped: () => !!shouldStop?.value,
  });
  const refreshTokenBeforeConnection = (tokenId) =>
    tokenRefresher.refreshTokenBeforeConnection(tokenId);

  /**
   * 并行强刷一组队长（稳定键 serverId:roleId）的 role token。
   *
   * ⚠️ 2026-10-10 盐场实跑复盘：不预热的话，每支队伍第一次 ensureConnection 都要在
   * 连接关键路径上付一次刷新往返（撞 25/min 限流时更慢），而 ensureConnection 的超时
   * 倒计时从调用瞬间起算，于是每个角色都先「连接超时」再重连连上。预热把这笔开销挪到
   * 正式开跑之前。
   * ⚠️ 2026-12-08 追加：预热本身必须用强刷 —— 旧版调 ensureTokenAvailable 被
   * 「token 字段有值就跳过」挡住，等于空转，预热了个寂寞。
   *
   * @param {string[]} keys 队长稳定键清单
   * @param {string} label 日志前缀
   * @returns {Promise<{total:number, attempted:number, failed:number, elapsedMs:number, skipped:boolean}>}
   */
  const prewarmTokenKeys = async (keys, label = "队长 token 预热") => {
    const seen = new Set();
    const tokenIds = [];
    for (const key of keys || []) {
      const tok = findTokenByKey(key);
      const id = tok?.id;
      if (id && !seen.has(id)) {
        seen.add(id);
        tokenIds.push(id);
      }
    }
    if (tokenIds.length === 0) {
      return { total: 0, attempted: 0, failed: 0, elapsedMs: 0, skipped: true };
    }

    const startedAt = Date.now();
    log(
      `${label}：强刷 ${tokenIds.length} 个 role token（对齐批量任务模式，把刷新挪出连接关键路径）…`,
      "info",
    );

    // 小并发推进：刷新接口有 25/min 速率限制，别一口气全压上去
    const concurrency = Math.max(1, Number(settings()?.tokenPrewarmConcurrency) || 4);
    let cursor = 0;
    let attempted = 0;
    let failed = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, tokenIds.length) }, async () => {
        for (;;) {
          const i = cursor++;
          if (i >= tokenIds.length) return;
          if (shouldStop?.value) return;
          try {
            await refreshTokenBeforeConnection(tokenIds[i]);
            attempted++;
          } catch (e) {
            failed++;
            log(`${label}失败：${e?.message || e}`, "warning");
          }
        }
      }),
    );

    const elapsedMs = Date.now() - startedAt;
    log(
      `${label}完成：${attempted}/${tokenIds.length} 已就绪${failed ? `，${failed} 个失败` : ""}，耗时 ${(elapsedMs / 1000).toFixed(1)}s`,
      failed ? "warning" : "success",
    );
    return { total: tokenIds.length, attempted, failed, elapsedMs, skipped: false };
  };

  /** 按队伍清单预热队长 token（runSaltFieldTeams 批量开跑前调用） */
  const prewarmLeaderTokens = (teams) =>
    prewarmTokenKeys((teams || []).map((t) => t?.leaderKey).filter(Boolean));

  /* -------------------- ① 同步角色信息 -------------------- */

  /**
   * 遍历「队长清单」（稳定键 serverId:roleId）里的角色，读取
   * roleId / legionId / legionName / 角色名并写入缓存。
   * 这是把「俱乐部」推导出来的唯一来源，用户不需要手填 legionId。
   */
  const syncSaltFieldRoles = async () => {
    const leaderKeys = cfg.getLeaderKeys();
    if (leaderKeys.length === 0) {
      message?.warning?.("还没有选择任何队长角色，请先在 Token 管理里勾选");
      return { ok: 0, failed: 0 };
    }

    if (isRunning) isRunning.value = true;
    if (shouldStop) shouldStop.value = false;

    log(`=== 开始同步 ${leaderKeys.length} 个队长角色 ===`, "info");

    // 先强刷全部队长 token（并发 4；连接时 60s 窗口内直接复用，不再逐个在关键路径上刷）
    try {
      await prewarmTokenKeys(leaderKeys, "同步前队长 token 强刷");
    } catch (e) {
      log(`队长 token 强刷异常，按原流程继续：${e?.message || e}`, "warning");
    }

    let ok = 0;
    let failed = 0;

    await Promise.all(
      leaderKeys.map(async (leaderKey) => {
        if (shouldStop?.value) return;
        const token = findTokenByKey(leaderKey);
        const label = token?.name || leaderKey;
        try {
          if (!token) {
            throw new Error(`该角色不在当前 Token 列表（${leaderKey}），请先到 Token 管理导入该角色`);
          }
          // 对齐批量任务模式：建连前先确保 token 新鲜（窗口内复用预热结果）
          await refreshTokenBeforeConnection(token.id);
          await ensureConnection(token.id);
          const role = await loadRoleInfo(tokenStore, token.id);
          if (!role) throw new Error("role_getroleinfo 未返回角色");

          let legionName = "";
          let legionId = Number(role.legionId || 0);
          try {
            const legion = await loadOwnLegion(tokenStore, token.id);
            if (legion) {
              legionId = Number(legion.id ?? legionId) || legionId;
              legionName = legion.name || "";
            }
          } catch (e) {
            log(`${label} 读取俱乐部名失败（不致命）: ${e?.message || e}`, "warning");
          }

          cfg.setRoleCacheEntry(leaderKey, {
            roleId: Number(role.roleId || 0),
            roleName: role.name || token?.name || "",
            legionId,
            legionName,
            serverId: Number(role.serverId || 0),
            serverName: role.serverName || "",
          });
          ok++;
          log(`${label} → ${role.name} (roleId ${role.roleId}) · 俱乐部 ${legionId} ${legionName}`, "success");
        } catch (e) {
          failed++;
          log(`${label} 同步失败: ${e?.message || e}`, "error");
        } finally {
          if (token) {
            try {
              tokenStore.closeWebSocketConnection(token.id);
            } catch {
              /* ignore */
            }
          }
          releaseConnectionSlot?.();
        }
      }),
    );

    const { teams, added, removed } = cfg.reconcileTeams();
    if (added.length) log(`新增 ${added.length} 支队伍（按新队长）`, "info");
    if (removed.length) log(`移除 ${removed.length} 支队伍（队长已取消）`, "info");
    log(`=== 同步完成：成功 ${ok} / 失败 ${failed}，当前 ${teams.length} 支队伍 ===`, ok ? "success" : "warning");

    if (isRunning) isRunning.value = false;
    return { ok, failed, teams };
  };

  /* -------------------- ①½ 只读名册（不依赖战场，开战前后都可用） -------------------- */

  /**
   * 用「常规方式」拉本俱乐部成员名单：主连接 legion_getinfo（无参数，返回调用者自己的俱乐部）。
   *
   * master 2026-09-16 定稿：提前编队发生在开战之前，此时进不了战场
   * （legion_getbattlefield / war_enterbattlefield 都不可用），所以编辑弹窗的
   * 「加载俱乐部成员」绝不能走战场探测（probeSaltFieldTeam）。
   * cId 不在这里取 —— 执行时用本场 roleMap 现算（抓包证实开战时按名册全量分配）。
   */
  const loadSaltFieldRoster = async (team) => {
    const t = tag(team);
    const token = findTokenByKey(team.leaderKey);
    if (!token) throw new Error(`队长的角色不在当前 Token 列表: ${team.leaderKey}（先到 Token 管理导入）`);

    // 对齐批量任务模式：role token 分钟级过期，建连前先强刷（60s 窗口内复用）
    // （放在 try 外：刷新阶段尚未占连接槽位，失败直接冒泡，无需走收尾）
    await refreshTokenBeforeConnection(token.id);

    try {
      await ensureConnection(token.id);
      const role = await loadRoleInfo(tokenStore, token.id);
      if (!role) throw new Error("role_getroleinfo 未返回角色");

      const legion = await loadOwnLegion(tokenStore, token.id);
      if (!legion) throw new Error("legion_getinfo 未返回俱乐部信息");

      const legionId = Number(legion.id || role.legionId || 0);
      const legionName = legion.name || "";
      const roster = rosterToArray(legion.members);

      cfg.setRoleCacheEntry(team.leaderKey, {
        roleId: Number(role.roleId || 0),
        roleName: role.name || token.name,
        legionId,
        legionName,
        serverId: Number(role.serverId || 0),
        serverName: role.serverName || "",
      });

      log(`${t} 名册加载完成：${legionName || legionId} 共 ${roster.length} 人（仅主连接，未进战场）`, "info");
      return { leaderKey: team.leaderKey, roleId: Number(role.roleId || 0), legionId, legionName, roster };
    } finally {
      try {
        tokenStore.closeWebSocketConnection(token.id);
      } catch {
        /* ignore */
      }
      releaseConnectionSlot?.();
    }
  };

  /* -------------------- ② 探测：连接 + 进战场 + 建候选池（不改状态） -------------------- */

  /**
   * 只做「连接 → 读角色/名册 → 进战场 → 读 roleMap」，不发送任何组队/布阵命令。
   * 用于界面预览候选池，以及正式执行前的前置校验。
   */
  const probeSaltFieldTeam = async (team, { logPrefix = "" } = {}) => {
    const t = tag(team);
    const token = findTokenByKey(team.leaderKey);
    if (!token) throw new Error(`队长的角色不在当前 Token 列表: ${team.leaderKey}（先到 Token 管理导入）`);

    // 对齐批量任务模式（master 2026-12-08）：role token 分钟级过期，
    // 建连前先强刷（60s 窗口内复用；无刷新来源的手动 token 维持旧行为）
    await refreshTokenBeforeConnection(token.id);
    await ensureConnection(token.id);
    const role = await loadRoleInfo(tokenStore, token.id);
    if (!role) throw new Error("role_getroleinfo 未返回角色");

    const legion = await loadOwnLegion(tokenStore, token.id);
    const legionId = Number(legion?.id || role.legionId || 0);
    const legionName = legion?.name || "";
    const roster = rosterToArray(legion?.members);
    const lineup = pickLineup(role);

    const bf = await tokenStore.sendMessageWithPromise(token.id, "legion_getbattlefield", {}, 10000);
    const info = bf?.info || null;
    if (!info?.battlefieldId) throw new Error("legion_getbattlefield 未返回 battlefieldId");
    if (info.canEnterWar === false) {
      throw new Error(`本场未开放进入（canEnterWar=false），battlefieldId=${info.battlefieldId}`);
    }

    await waitBattlefieldSlot();
    // role token 可能是「连接时才按需刷新」出来的：必须重新取一次最新值，
    // 不能用 ensureConnection 之前的旧引用（那时 token 字段还是空的）
    const freshToken = findFreshTokenByKey(team.leaderKey) || token;
    if (!freshToken.token) {
      releaseBattlefieldSlot();
      throw new Error("Token 为空且自动刷新失败，请重新导入 BIN");
    }
    const frameMeta = () => ({
      teamId: team.id,
      teamName: team.name,
      legionId,
      leaderKey: team.leaderKey,
      battlefieldId: info.battlefieldId,
    });
    const session = new LegionWarSession({
      url: buildLegionWarUrl(freshToken.token, info.sid),
      battlefieldId: info.battlefieldId,
      heartbeatMs: 5000,
      // 自身 roleId：身份（cId）由 roleMap 反查确定，避免广播帧污染
      ownerRoleId: Number(role?.roleId) || 0,
      onTimeout: (label) => logPrefix && log(`${t} 等待 ${label} 超时`, "warning"),
      // 帧录制：recv 侧（含服务端广播与命令响应）
      onFrame: (msg) => {
        if (typeof onWarFrame !== "function") return;
        try {
          onWarFrame(frameMeta(), {
            dir: "recv",
            cmd: msg?.cmd || "?",
            seq: msg?.seq,
            ack: msg?.ack,
            code: msg?.code,
            error: msg?.error,
            body: msg?.rawData,
          });
        } catch {
          /* 录制失败不影响执行 */
        }
      },
    });
    // 帧录制：send 侧（布阵/邀请/登场/快照轮询等）
    if (typeof onWarFrame === "function") {
      session.client.onSendFrame = (raw) => {
        try {
          onWarFrame(frameMeta(), { dir: "send", ...raw });
        } catch {
          /* ignore */
        }
      };
    }

    try {
      await session.init();
      const entered = await session.enterBattlefield(Number(settings().enterTimeoutMs) || 15000);
      if (!entered.ok) throw new Error("进入战场超时（未拿到 roleCodeId）");

      const myCid = session.roleCodeId;
      const ownRoleId = Number(role.roleId || 0);
      const roleMap = session.roleMap || {};

      cfg.setRoleCacheEntry(team.leaderKey, {
        roleId: ownRoleId,
        roleName: role.name || token.name,
        legionId,
        legionName,
        serverId: Number(role.serverId || 0),
        serverName: role.serverName || "",
      });

      return {
        ok: true,
        leaderKey: team.leaderKey,
        /** 运行时连接句柄（仅本次会话有效；身份请用 leaderKey） */
        tokenId: token.id,
        tokenName: token.name,
        roleId: ownRoleId,
        roleName: role.name,
        legionId,
        legionName,
        roster,
        lineup,
        roleMap,
        myCid,
        battlefieldId: info.battlefieldId,
        activityWindow: {
          start: Number(info.startTime || 0),
          end: Number(info.endTime || 0),
          phase: info.phase || "",
        },
        teamMemberCids: session.teamMemberCids(myCid),
        session,
      };
    } catch (e) {
      session.close();
      releaseBattlefieldSlot();
      try {
        tokenStore.closeWebSocketConnection(token.id);
      } catch {
        /* ignore */
      }
      releaseConnectionSlot?.();
      throw e;
    }
  };

  /** 探测完请务必收尾，释放两条连接的槽位（先排空战场发送队列，防队内帧被竞态吞掉） */
  const closeProbe = async (probe) => {
    try {
      await probe?.session?.closeAsync();
    } catch {
      try {
        probe?.session?.close();
      } catch {
        /* ignore */
      }
    }
    releaseBattlefieldSlot();
    try {
      tokenStore.closeWebSocketConnection(probe.tokenId);
    } catch {
      /* ignore */
    }
    releaseConnectionSlot?.();
  };

  /** 仅预览候选池（界面用）：探测 + 计算 + 立刻收尾 */
  const previewSaltFieldTeamCandidates = async (team) => {
    const probe = await probeSaltFieldTeam(team);
    try {
      const teams = cfg.getTeams();
      const siblingOccupied = teams
        .filter((x) => String(x.leaderKey) !== String(team.leaderKey))
        .filter((x) => Number(x.legionId) === Number(probe.legionId))
        .flatMap((x) => [...(x.memberRoleIds || [])]);
      const cache = cfg.getRoleCache();
      const ownRoleId = Number(cache[String(team.leaderKey)]?.roleId || 0);
      const pool = cfg.buildCandidatePool({
        roster: probe.roster,
        roleMap: probe.roleMap,
        excludeRoleIds: [ownRoleId, ...(team.memberRoleIds || []), ...siblingOccupied],
      });
      return { probe, pool, siblingOccupied };
    } finally {
      await closeProbe(probe);
    }
  };

  /* -------------------- ③ 执行单支队伍 -------------------- */

  /** 登场重试窗口默认值：失败每 1 秒重试，超窗抛错（可在 saltFieldConfig.settings.deployWindowMs 调大） */
  const DEPLOY_RETRY_WINDOW_MS = 30000;

  /**
   * 登场（带重试）：war_setbattleteam 在队友未完成入队确认时会失败，
   * 失败后每隔 1 秒重试；等待太久说明出问题了，抛错跳过该队伍。
   */
  const deployWithRetry = async (probe, lineup, t, windowMs = DEPLOY_RETRY_WINDOW_MS) => {
    const startedAt = Date.now();
    for (;;) {
      if (shouldStop?.value) throw new Error("已手动停止（登场阶段）");
      const dp = await probe.session.deploy({
        battleTeam: lineup.battleTeam,
        lordWeaponId: lineup.lordWeaponId,
        petUId: lineup.petUId,
      }, 10000);
      if (dp.ok) {
        const pos = dp.role?.position || {};
        log(`${t} 登场完成 ${dp.role?.state || "?"}(${pos.x ?? "?"}, ${pos.y ?? "?"})`, "success");
        return dp;
      }
      if (Date.now() - startedAt > windowMs) {
        throw new Error(
          `登场重试 ${Math.round(windowMs / 1000)}s 仍未成功（最后状态 ${dp.role?.state || "watching"}）——跳过该队伍`,
        );
      }
      log(`${t} 登场未确认（${dp.role?.state || "watching"}），1 秒后重试`, "warning");
      await sleep(1000);
    }
  };

  /**
   * probe 阶段重试（master 2026-10-06：probe 失败就重试，别直接放弃整队）。
   * 最多 3 次；瞬时错误短退避（2s/4s），限流错误退避 10s；hard（配置/3000070 类）与手动停止不重试。
   */
  const probeWithRetry = async (team, t) => {
    const attempts = 3;
    let lastErr = null;
    for (let i = 1; i <= attempts; i++) {
      if (shouldStop?.value) throw new Error("已手动停止（probe 阶段）");
      try {
        return await probeSaltFieldTeam(team);
      } catch (e) {
        lastErr = e;
        const cat = classifySaltFieldError(e?.message, "probe");
        if (cat === "hard" || cat === "stopped" || i === attempts) throw e;
        const wait = cat === "rate-limit" ? 10000 : 2000 * i;
        log(`${t} probe 失败（第 ${i}/${attempts} 次，阶段 ${cat}）：${e?.message || e} —— ${wait / 1000}s 后重试`, "warning");
        await sleep(wait);
      }
    }
    throw lastErr;
  };


  /**
   * 一支队伍的完整流程：进战场 → 选阵容 → 组队 → 登场 → 校验。
   *
   * 执行模式（team.mode，master 2026-09-16 定稿）：
   *   · immediate 立即：拉一次可组队清单；指定队员不在清单的直接放弃；
   *     开机动则按优先级从候选池补人（不强制补满 5 人），不开机动不补人；组完即登场。
   *   · wait 等待：持续刷新可组队清单，指定队员「出现」（未登场且未被任何队伍组走，
   *     即战场 state=watching）一个就组一个，直到全部组上再登场；一直等，不自动收尾
   *     （手动停止 = 按当前已组队伍登场）；忽略机动开关。
   *
   * @returns {object} 结果对象（不再抛错，失败信息在结果里）
   */
  const runOneSaltFieldTeam = async (team, attempt = 1) => {
    const t = attempt > 1 ? `${tag(team)}·补跑#${attempt - 1}` : tag(team);
    const mode = team.mode === "wait" ? "wait" : "immediate";
    const startedAt = Date.now();
    const result = {
      teamId: team.id,
      legionId: team.legionId,
      leaderKey: team.leaderKey,
      mode,
      attempt,
      ok: false,
      stage: "init",
      category: "",
      invited: [],
      failed: [],
      teamMembers: [],
      error: "",
    };

    let probe = null;
    try {
      // 1) 连接 + 定俱乐部 + 拿阵容 + roleMap（复用探测流程；失败自动重试，别直接放弃整队）
      result.stage = "probe";
      probe = await probeWithRetry(team, t);
      const { legionId, legionName, lineup, roleMap, myCid, roleId } = probe;
      const ownRoleId = Number(roleId || 0);

      // 1.5) 队长被拉走检测（master 2026-10-06：其它队长的队伍里有我们 → 标记 + 补跑）
      const pulledBy = detectCaptainPulled(probe.session.state, myCid);
      if (pulledBy) {
        const err = new Error(`captain-pulled：队长 cId ${myCid} 已被其它队伍拉走（在队长 ${pulledBy} 的队伍里）`);
        err.code = "captain-pulled";
        throw err;
      }

      log(
        `${t} 进入战场 ${probe.battlefieldId} · ${legionName || legionId} · 自身 cId ${myCid}` +
          ` · 模式：${mode === "wait" ? "等待" : "立即"}`,
        "info",
      );
      log(`${t} roleMap ${Object.keys(roleMap).length} 人（本俱乐部）`, "info");

      if (!lineup.battleTeam) {
        throw new Error("角色没有可用的主阵容（battleTeam 为空），请先在游戏里配置阵容");
      }

      const teams = cfg.getTeams();
      const siblingOccupied = teams
        .filter((x) => String(x.leaderKey) !== String(team.leaderKey))
        .filter((x) => Number(x.legionId) === Number(legionId))
        .flatMap((x) => [...(x.memberRoleIds || [])]);

      const specifiedAll = [...new Set((team.memberRoleIds || []).map(Number))].filter(
        (r) => r && r !== ownRoleId,
      );
      // 队伍硬上限 5 人 = 1 队长 + 4 队员（master 2026-09-16 强调）；配置写超时这里兜底截断
      const specified = specifiedAll.slice(0, 4);
      if (specifiedAll.length > 4) {
        for (const roleId of specifiedAll.slice(4)) {
          result.failed.push({ roleId, reason: "超过队员上限 4 人，被忽略（请修正队伍配置）" });
        }
        log(
          `${t} 指定队员 ${specifiedAll.length} 人 > 上限 4，只取前 4 个（cId ${specified
            .map((r) => roleMap[String(r)]?.cId ?? "?")
            .join(",")}），多余的被忽略`, "warning",
        );
      }

      const cidOf = (roleId) => {
        const v = Number(roleMap[String(roleId)]?.cId ?? NaN);
        return Number.isFinite(v) ? v : null;
      };

      /** 发一次邀请并记日志；不写 result（失败处理交给调用方） */
      const doInvite = async (roleId, cId) => {
        const inv = await probe.session.inviteJoinTeam(cId);
        const r = inv.role;
        if (inv.ok) {
          log(`${t} 邀请 cId ${cId} ${r?.name || roleId} ✓ 已就位（队伍 ${inv.members.length} 人）`, "success");
        } else {
          const why = probe.session.describeInviteFailure?.(cId) || "未知原因";
          log(`${t} 邀请 cId ${cId} ${r?.name || roleId} 未就位：${why}（队伍 ${inv.members.length} 人）`, "warning");
        }
        return inv;
      };

      // 2) 选阵容（两种模式都先布阵）
      result.stage = "setBattleTeam";
      const bt = await probe.session.setBattleTeam({
        battleTeam: lineup.battleTeam,
        lordWeaponId: lineup.lordWeaponId,
        petUId: lineup.petUId,
      });
      log(
        `${t} 提交阵容 ${[...lineup.battleTeam.values()].join("/")} ${bt.ok ? "✓" : "（未收到确认帧，继续）"}`,
        bt.ok ? "success" : "warning",
      );

      // 3) 组队
      let targets = []; // 实际发过邀请的 {roleId, cId}
      const fillLog = [];

      if (mode === "immediate") {
        /* ---------- 立即模式：一次清单，缺席放弃，机动可选补齐 ---------- */
        result.stage = "prepare";
        let memberRoleIds = [...specified];
        if (team.mobile) {
          const pool = cfg.buildCandidatePool({
            roster: probe.roster,
            roleMap,
            excludeRoleIds: [ownRoleId, ...specified, ...siblingOccupied],
          });
          const picked = cfg.pickMobileFill({
            candidatePoolAvailable: pool.available,
            team: { leaderRoleId: ownRoleId, memberRoleIds: specified },
            occupiedRoleIds: siblingOccupied,
          });
          if (picked.length) {
            memberRoleIds = [...specified, ...picked.map((p) => p.roleId)];
            fillLog.push(...picked.map((p) => `cId ${p.cId} ${p.name}(${p.isOffline ? "离线" : "在线"})`));
          } else {
            log(`${t} 机动开启但候选池无人可补，按现有队员登场`, "info");
          }
        }

        for (const roleId of memberRoleIds) {
          const cId = cidOf(roleId);
          if (cId === null) {
            result.failed.push({ roleId, reason: "不在本俱乐部 roleMap（跨俱乐部或本场未参战）" });
            log(`${t} 队员 ${roleId} 不在本俱乐部 roleMap，已放弃`, "error");
            continue;
          }
          targets.push({ roleId, cId });
        }

        log(
          `${t} 队伍构成：队长 cId ${myCid}` +
            (targets.length ? ` + 队员 ${targets.map((x) => `cId ${x.cId}`).join(", ")}` : "（无队员）") +
            (fillLog.length ? `｜机动补齐 ${fillLog.join("、")}` : ""),
          "info",
        );
        result.invited = targets.map((x) => x.cId);

        result.stage = "invite";
        const gap = Math.max(300, Number(settings().inviteIntervalMs) || 1200);
        /** 真正入队的成员 cId —— 只有这些人才需要等「正式就位」 */
        const joined = [];
        for (let i = 0; i < targets.length; i++) {
          if (shouldStop?.value) {
            result.error = "已手动停止";
            break;
          }
          const { roleId, cId } = targets[i];

          // 邀请前先验状态：不在观战态（watching）的人根本拉不动，
          // 与其白发一次 war_invitejointeam 再干等 15s 超时，不如直接放弃（2026-10-11 master 口径）。
          // not_in_field 例外：多半是快照滞后，仍按原样试一次。
          const rd = getInviteReadiness(probe.session.state, cId, myCid);
          if (!rd.ready) {
            if (rd.reason === "in_my_team") {
              joined.push(cId);
              log(`${t} 队员 cId ${cId} 已在本队名单内，无需再邀请`, "info");
              continue;
            }
            if (rd.reason !== "not_in_field") {
              result.failed.push({ roleId, cId, reason: `未发起邀请：${describeInviteState(rd.reason)}` });
              log(
                `${t} 队员 cId ${cId} 当前 ${rd.reason}（非观战态）——直接放弃，不发起邀请`,
                "warning",
              );
              continue;
            }
          }

          const inv = await doInvite(roleId, cId);
          if (inv.ok) {
            joined.push(cId);
          } else {
            const why = probe.session.describeInviteFailure?.(cId) || "邀请未就位（超时）";
            result.failed.push({ roleId, cId, reason: why });
          }
          if (i < targets.length - 1) await sleep(gap);
        }
        // 必须「全员正式就位」才能登场（占位≠就位；含未就位成员时全队无法登场）
        // ⚠️ 2026-10-10 盐场实跑复盘：want 原先取全部 targets（含邀请失败者），
        //    等待条件因此永不成立 → 必然打满 30s → throw 跳过整队 → 已经组队成功的
        //    队友一起被放弃。实测 8 轮因此一次 war_setbattleteam 都没发出。
        //    正确做法：只等真正入队的 joined。
        if (targets.length && !shouldStop?.value) {
          const missing = targets.length - joined.length;
          if (missing > 0) {
            log(`${t} ${missing}/${targets.length} 名队员未拉进来，按现有 ${joined.length + 1} 人登场`, "warning");
          }
          result.expectedMembers = 1 + joined.length;
          if (joined.length === 0) {
            log(`${t} 无人入队，跳过等待就位，直接进入登场`, "warning");
          } else {
            const want = joined;
            result.stage = "confirm";
            log(`${t} 等待 ${want.length} 名已入队成员正式就位（每人邀请后约 8 秒准备期）…`, "info");
            const settled = await probe.session.waitForState(
              (s) => {
                const u = getUnsettledMembers(s, myCid, want);
                return u.notInTeam.length === 0 && u.stillPreparing.length === 0;
              },
              30000,
              300,
            );
            if (!settled) {
              const u = getUnsettledMembers(probe.session.state, myCid, want);
              const detail = [
                u.notInTeam.length ? `未入名单 cId ${u.notInTeam.join(",")}` : "",
                u.stillPreparing.length ? `仍在准备期 cId ${u.stillPreparing.join(",")}（还需 ${u.readySecLeft}s）` : "",
              ].filter(Boolean).join("；");
              throw new Error(`全员就位超时（30s）：${detail}——跳过该队伍`);
            }
            log(`${t} ${want.length} 名全员已正式就位，开始登场`, "success");
          }
        } else {
          result.expectedMembers = 1;
        }
      } else {
        /* ---------- 等待模式：持续刷新清单，出现一个组一个，全部组上再登场 ---------- */
        result.stage = "wait";
        if (specified.length === 0) {
          log(`${t} 等待模式未指定任何队员，直接登场`, "warning");
        } else {
          log(
            `${t} 等待开始：等 ${specified.length} 名指定队员「出现」（未登场且未被其它队伍组走，即战场 watching）` +
              `；一直等，手动停止 = 按当前已组队伍登场`,
            "info",
          );
          log(
            `${t} 提示：等待期间持续占用 1 个战场连接槽位（当前上限 ${settings().maxActiveBattlefield}，等待队伍多时请调大）`,
            "info",
          );

          const pollMs = Math.max(3000, Number(settings().waitPollMs) || 12000);
          const gap = Math.max(300, Number(settings().inviteIntervalMs) || 1200);
          const mine = () => new Set(probe.session.teamMemberCids(myCid).map(Number));
          const warned = new Set();
          const warnOnce = (key, fn) => {
            if (!warned.has(key)) {
              warned.add(key);
              fn();
            }
          };

          // cId 缺失的队员永远等不到，提前说清楚
          for (const roleId of specified) {
            if (cidOf(roleId) === null) {
              warnOnce(`nocid:${roleId}`, () =>
                log(`${t} 队员 ${roleId} 不在本俱乐部 roleMap（跨俱乐部或本场未参战），将一直等待`, "warning"),
              );
            }
          }

          const waitStart = Date.now();
          for (;;) {
            if (shouldStop?.value) {
              result.error = "已手动停止（按当前已组队伍登场收尾）";
              log(`${t} 手动停止：按当前已组队伍登场收尾`, "warning");
              break;
            }

            // 主动拉快照：观测外部变化（被别人组走 / 自行登场）+ 补漏掉的增量帧
            const rf = await probe.session.refreshBattlefieldInfo();
            if (!rf.ok) warnOnce("refresh", () => log(`${t} 拉取战场快照超时（继续轮询）`, "warning"));

            const mineSet = mine();
            const pending = specified.filter((roleId) => {
              const cId = cidOf(roleId);
              return cId === null || !mineSet.has(cId);
            });

            if (pending.length === 0) break;

            for (const roleId of pending) {
              if (shouldStop?.value) break;
              const cId = cidOf(roleId);
              if (cId === null) continue; // 已警告过
              const rd = getInviteReadiness(probe.session.state, cId, myCid);
              if (rd.ready) {
                const inv = await doInvite(roleId, cId);
                if (inv.ok && !targets.some((x) => x.roleId === roleId)) targets.push({ roleId, cId });
                await sleep(gap);
              } else if (rd.reason !== "in_my_team") {
                warnOnce(`state:${roleId}:${rd.reason}`, () => {
                  const why =
                    rd.reason === "not_in_field"
                      ? "尚未出现在战场"
                      : rd.reason === "teaming"
                        ? "已被其它队伍组走"
                        : rd.reason === "idle"
                          ? "已自行登场"
                          : `状态 ${rd.reason}`;
                  log(`${t} 队员 ${roleId}（cId ${cId}）未出现：${why}，继续等待`, "info");
                });
              }
            }

            // 完成判定：全部指定队员都已在自己队里
            const mineNow = mine();
            const done = specified.every((roleId) => {
              const cId = cidOf(roleId);
              return cId !== null && mineNow.has(cId);
            });
            if (done) break;

            await sleep(pollMs);
          }

          const waitedSec = ((Date.now() - waitStart) / 1000).toFixed(0);
          const confirmed = specified.filter((roleId) => {
            const cId = cidOf(roleId);
            return cId !== null && mine().has(cId);
          });
          result.waitedMs = Date.now() - waitStart;
          result.invited = confirmed.map((roleId) => cidOf(roleId));
          result.expectedMembers = 1 + confirmed.length;
          for (const roleId of specified) {
            if (!confirmed.includes(roleId)) {
              result.failed.push({ roleId, cId: cidOf(roleId), reason: "等待中止/未出现" });
            }
          }
          log(
            `${t} 等待结束：用时 ${waitedSec}s，确认入队 ${confirmed.length}/${specified.length}` +
              (confirmed.length === specified.length ? "（全员到齐）" : "（未到齐）"),
            confirmed.length === specified.length ? "success" : "warning",
          );
        }
      }

      // 4) 登场（失败每 1 秒重试，窗口超时则抛错跳过该队伍；窗口可用 settings.deployWindowMs 调大）
      result.stage = "deploy";
      const deployWindowMs = Math.max(10000, Number(settings().deployWindowMs) || DEPLOY_RETRY_WINDOW_MS);
      const dp = await deployWithRetry(probe, lineup, t, deployWindowMs);
      result.deployState = dp.role?.state || null;
      result.teamMembers = probe.session.teamMemberCids(myCid);

      // 5) 校验
      result.stage = "verify";
      const expected = result.expectedMembers ?? 1 + targets.length;
      if (specified.length === 0 && targets.length === 0) {
        // 单人队（master 明确支持"有多少人组多少人"，最少 1 人）：从未发过邀请。
        // teamMap 的组队条目由组队动作创建，此时可能没有自己的条目
        // （teamMemberCids 返回 []），人数校验无意义 —— 以登场结果为准。
        result.ok = !!dp.ok;
        if (result.ok) {
          log(`${t} 校验通过：单人登场，无队员（未发过邀请）`, "success");
        } else {
          result.error = result.error || "单人登场未确认";
          log(`${t} 校验失败：单人登场未确认（角色仍是 ${dp.role?.state || "watching"}）`, "error");
        }
      } else {
        result.ok = result.teamMembers.length === expected;
        if (!result.ok) {
          result.error = result.error || `队伍人数 ${result.teamMembers.length} ≠ 预期 ${expected}`;
          log(`${t} 校验失败：teamMap[${myCid}].mCodeIds = [${result.teamMembers.join(",")}]，预期 ${expected} 人`, "error");
        } else {
          log(`${t} 校验通过：${result.teamMembers.length} 人 [${result.teamMembers.join(",")}]`, "success");
        }
      }

      // 战场状态快照：供页面展示队伍状态（已登场/已组队/未组队/等待复活）与实战数据采集
      try {
        const st = probe.session.state;
        const watchCids = [myCid, ...new Set([...(result.invited || []), ...targets.map((x) => x.cId)])];
        const roles = {};
        for (const c of watchCids) {
          const r = st.roles?.[String(c)];
          if (r) {
            roles[c] = {
              state: r.state,
              position: r.position,
              isOnline: r.isOnline,
              dieTime: r.dieTime,
              reviveTime: r.reviveTime,
            };
          }
        }
        result.finalState = {
          myCid,
          leaderState: st.roles?.[String(myCid)]?.state || null,
          teamMembers: probe.session.teamMemberCids(myCid),
          roles,
        };
      } catch {
        /* 快照失败不影响结果 */
      }
    } catch (e) {
      result.error = e?.message || String(e);
      result.category = e?.code === "captain-pulled" ? "captain-pulled" : classifySaltFieldError(result.error, result.stage);
      log(`${t} 执行失败（阶段 ${result.stage}，分类 ${result.category}）: ${result.error}`, "error");
    } finally {
      if (probe) await closeProbe(probe);
      result.elapsedMs = Date.now() - startedAt;
      if (!result.category) result.category = result.ok ? "ok" : classifySaltFieldError(result.error, result.stage);
      log(
        `${t} 结束，用时 ${(result.elapsedMs / 1000).toFixed(1)}s，${result.ok ? "成功" : `未完全成功（${result.category}）`}`,
        result.ok ? "success" : "warning",
      );
    }
    return result;
  };

  /* -------------------- ④ 批量执行 -------------------- */

  /**
   * 执行队伍。传 teamIds 则只跑指定的，否则跑全部启用的。
   * 同一俱乐部的队伍串行（避免自己抢自己的名额），不同俱乐部之间并行。
   */
  const runSaltFieldTeams = async (teamIds = null) => {
    const all = cfg.getTeams();
    const picked = all.filter((t) => (teamIds ? teamIds.includes(t.id) : t.enabled !== false));
    if (picked.length === 0) {
      message?.warning?.("没有可执行的队伍");
      return [];
    }

    const groups = cfg.groupTeamsByLegion(picked);
    const runnable = groups.filter((g) => g.enabled !== false);
    const skipped = groups.filter((g) => g.enabled === false);
    skipped.forEach((g) => log(`俱乐部 ${g.legionId} ${g.legionName} 已禁用，跳过 ${g.teams.length} 支队伍`, "warning"));

    if (isRunning) isRunning.value = true;
    if (shouldStop) shouldStop.value = false;

    log(`=== 开始执行：${runnable.length} 个俱乐部 / ${runnable.reduce((n, g) => n + g.teams.length, 0)} 支队伍 ===`, "info");

    // 先并行预热队长 token：避免每支队伍在首连关键路径上各自付一次刷新往返
    try {
      await prewarmLeaderTokens(runnable.flatMap((g) => g.teams));
    } catch (e) {
      log(`token 预热异常，按原流程继续：${e?.message || e}`, "warning");
    }

    const results = [];
    const attemptsByTeam = new Map(); // teamId -> 已尝试次数

    /** 一轮执行：俱乐部内串行，俱乐部间并行（每队记录 attempt 次数） */
    const runTeams = async (teams) => {
      const roundGroups = cfg.groupTeamsByLegion(teams);
      await Promise.all(
        roundGroups.map(async (g) => {
          for (const team of g.teams) {
            if (shouldStop?.value) break;
            const attempt = (attemptsByTeam.get(team.id) || 0) + 1;
            attemptsByTeam.set(team.id, attempt);
            const r = await runOneSaltFieldTeam(team, attempt);
            results.push(r);
          }
        }),
      );
    };

    // 第 1 轮：全量
    await runTeams(runnable.flatMap((g) => g.teams));

    // 补跑轮（master 2026-10-06：不等冷却，1 秒节奏立即补跑；hard/stopped 不补，最多 saltfieldRetryRounds 轮）
    const maxRounds = Math.max(1, Number(settings().saltfieldRetryRounds) || 3);
    const retryableCategory = (cat) => cat === "transient" || cat === "rate-limit" || cat === "captain-pulled";
    const allTeams = runnable.flatMap((g) => g.teams);
    for (let round = 2; round <= maxRounds && !shouldStop?.value; round++) {
      const retryTeams = allTeams.filter((team) => {
        if ((attemptsByTeam.get(team.id) || 0) >= maxRounds) return false;
        const last = [...results].reverse().find((r) => r.teamId === team.id);
        return !!last && !last.ok && retryableCategory(last.category);
      });
      if (retryTeams.length === 0) break;
      log(`=== 补跑第 ${round - 1} 轮：${retryTeams.length} 支失败队伍（1 秒节奏，立即出发） ===`, "info");
      await sleep(1000);
      await runTeams(retryTeams);
    }

    // 最终汇总：每队取「最后一次尝试」的结果
    const finals = allTeams
      .map((team) => [...results].reverse().find((r) => r.teamId === team.id))
      .filter(Boolean);
    const okAll = finals.filter((r) => r.ok);
    const okFirst = okAll.filter((r) => (r.attempt || 1) === 1);
    const okRetried = okAll.filter((r) => (r.attempt || 1) > 1);
    const pulled = finals.filter((r) => !r.ok && r.category === "captain-pulled");
    const stopped = finals.filter((r) => r.category === "stopped");
    const failedOther = finals.filter((r) => !r.ok && r.category !== "captain-pulled" && r.category !== "stopped");
    const allOk = okAll.length === finals.length;

    log(
      `=== 最终汇总：成功 ${okAll.length}/${finals.length}（首轮 ${okFirst.length} + 补跑 ${okRetried.length}）` +
        `｜被拉走 ${pulled.length}｜仍失败 ${failedOther.length}｜手停 ${stopped.length} ===`,
      allOk ? "success" : "warning",
    );
    failedOther.forEach((r) => log(`  ✗ ${r.leaderKey}（${r.category}）: ${r.error}`, "warning"));

    if (isRunning) isRunning.value = false;
    message?.[allOk ? "success" : "warning"]?.(
      `自动盐场完成：成功 ${okAll.length}/${finals.length}` +
        (pulled.length ? `，被拉走 ${pulled.length}` : "") +
        (failedOther.length ? `，仍失败 ${failedOther.length}` : ""),
    );
    return results;
  };

  return {
    battlefieldQueue,
    syncSaltFieldRoles,
    loadSaltFieldRoster,
    probeSaltFieldTeam,
    closeProbe,
    previewSaltFieldTeamCandidates,
    runOneSaltFieldTeam,
    runSaltFieldTeams,
  };
}

export default createTasksSaltField;

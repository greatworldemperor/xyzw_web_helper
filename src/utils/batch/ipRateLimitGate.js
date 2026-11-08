/**
 * IP 级限流全局闸门（2026-11-09 master 口径）。
 *
 * 抓包证据：23:36:08.928~09.941 的 1.01 秒内，同一 IP 发出 18 次
 * role_getroleinfo（9 账号 × 2），前 ~10 帧放行、后 8 帧集中回 200350。
 * 限流按【IP + 时间窗口内的登录帧数】计，不按账号。于是一个账号撞限流，
 * 说明整个 IP 的配额窗口已经打满 —— 此时让其它账号「继续跑」只会继续往
 * 同一个窗口里塞登录帧，制造更多 200350 并推迟冷却结束。
 *
 * 所以调度层要的是【全局】开关，不是账号级并发控制：
 *   · 任一账号撞限流 → trip() 关闸，所有 worker 停止取新号 / 停止建连；
 *   · 统一冷却（默认取「限流重试间隔」，与 tokenStore 一致）后自动开闸；
 *   · 用户点「已更换 IP，立即重试」→ resume() 立刻开闸；
 *   · 开闸后 nextSlot() 把「放行下一个账号」的时刻全局错峰，避免冷却一结束
 *     又在同一秒打出一波 9 连登录，把刚恢复的配额瞬间打爆。
 *
 * 纯模块，不依赖 Vue / Pinia；now / sleep 可注入，便于单测用假时钟。
 */

import { getRateLimitRetryMs } from "../helperTaskRunner.js";

export const IP_GATE_DEFAULTS = {
  /** 相邻两个账号被放行的最小间隔（ms）——把登录帧密度摊平 */
  loginStaggerMs: 400,
  /** 闸门关闭时轮询是否可开闸的间隔（ms） */
  pollMs: 500,
};

/** 可在浏览器 localStorage 里实机调参：ipGateLoginStaggerMs，夹紧 50~5000。 */
export const getLoginStaggerMs = () => {
  try {
    const raw = Number(
      globalThis.localStorage?.getItem?.("ipGateLoginStaggerMs"),
    );
    if (Number.isFinite(raw) && raw > 0) {
      return Math.min(5000, Math.max(50, Math.trunc(raw)));
    }
  } catch {
    /* node 测试环境没有 localStorage → 用默认值 */
  }
  return IP_GATE_DEFAULTS.loginStaggerMs;
};

const defaultSleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export const createIpRateLimitGate = (options = {}) => {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  let staggerMs =
    options.staggerMs != null
      ? Math.max(0, Number(options.staggerMs))
      : getLoginStaggerMs();
  const pollMs = Math.max(
    50,
    Number(options.pollMs) || IP_GATE_DEFAULTS.pollMs,
  );
  const getCooldownMs =
    options.cooldownMs != null
      ? () => Math.max(0, Number(options.cooldownMs))
      : () => getRateLimitRetryMs();

  let closedAt = 0;
  let openAt = 0;
  let lastReleaseAt = 0;
  let lastReason = "";
  let tripCount = 0;

  const isOpen = () => openAt <= 0 || now() >= openAt;

  const getState = () => ({
    open: isOpen(),
    closedAt,
    openAt,
    remainMs: Math.max(0, openAt - now()),
    lastReason,
    tripCount,
    staggerMs,
  });

  /**
   * 触发全局冷却。🔴 冷却期内重复触发【不延长】截止时间：
   * 否则「持续撞限流」会把开闸时间无限往后推，没人能再跑。
   * 冷却自然结束后再撞，视为新一波，重新计时。
   */
  const trip = (reason = "") => {
    if (!isOpen()) return false;
    const t = now();
    closedAt = t;
    openAt = t + getCooldownMs();
    lastReason = String(reason || "");
    tripCount += 1;
    lastReleaseAt = 0; // 开闸后重新起算错峰节奏
    return true;
  };

  /** 用户确认已换 IP：立刻开闸，并以当前时刻作为错峰起点。 */
  const resume = () => {
    closedAt = 0;
    openAt = 0;
    lastReleaseAt = now();
    return true;
  };

  /** 每轮批量开始前调用，避免上一轮的冷却状态残留到新任务。 */
  const reset = () => {
    closedAt = 0;
    openAt = 0;
    lastReleaseAt = 0;
    lastReason = "";
    tripCount = 0;
  };

  /** 等待开闸；shouldStop 命中时返回 false，让 worker 直接退出。 */
  const waitForOpen = async (shouldStop) => {
    while (!isOpen()) {
      if (shouldStop?.()) return false;
      await sleep(Math.min(pollMs, Math.max(1, openAt - now())));
    }
    return !shouldStop?.();
  };

  /**
   * 取下一个账号前调用，保证全局相邻两次放行至少隔 staggerMs。
   * lastReleaseAt 在任何 await 之前同步更新，所以多个 worker 同时调用
   * 会自然拿到递增的放行时刻，不会挤在同一毫秒。
   */
  const nextSlot = async () => {
    const t = now();
    const target = Math.max(t, lastReleaseAt + staggerMs);
    lastReleaseAt = target;
    const delay = target - t;
    if (delay > 0) await sleep(delay);
    return target;
  };

  /** 设置面板运行时调参：立即生效，不必刷新页面或重建闸门。 */
  const setStaggerMs = (ms) => {
    const value = Math.min(
      5000,
      Math.max(50, Math.trunc(Number(ms) || IP_GATE_DEFAULTS.loginStaggerMs)),
    );
    staggerMs = value;
    return value;
  };

  return {
    trip,
    resume,
    reset,
    isOpen,
    getState,
    waitForOpen,
    nextSlot,
    setStaggerMs,
  };
};

/** 全局唯一实例：tokenStore 负责关闸/开闸，批量调度负责等闸/错峰。 */
export const ipRateLimitGate = createIpRateLimitGate();

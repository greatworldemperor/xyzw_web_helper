export const HELPER_BATCH_SIZE = 10;
export const HELPER_BATCH_DELAY_MS = 300;
export const HELPER_COMMAND_TIMEOUT_MS = 5000;
export const HELPER_RETRY_DELAY_MS = 1000;
export const HELPER_MAX_RETRIES = 2;

// 统一限流重试口径（2026-09-28 master 口径，2026-11-03 / 11-09 修订）：
//   命中服务器限流 → 按可调间隔（默认 20 秒）重试，不再设次数上限（持续重试到成功为止）。
//   400340 的弹窗/自动关窗由 tokenStore 统一控制器负责，这里只是兜底的间隔与上限。
export const RATE_LIMIT_MAX_RETRIES = Infinity;

// ===== 限流重试间隔（可调，master 2026-11-09 口径）=====
// 默认 20s：60s 停顿太长（批量收菜撞一次 200350 就整批静默一分钟，2026-11-09
// 01:41 首跑实测），master 要求调短；20s 既明显缩短停顿，又留了服务端 IP 冷却
// 的余量，避免 5~10s 那种「切 IP 瞬断被误判成连接失败」的密集重试。
// 批量页设置面板可调（想更快就往下试，5~600 秒）。localStorage 键 = rateLimitRetrySec，
// 单位秒，夹紧 5~600；node 测试环境无 localStorage → 用默认值。
// ⚠️ 两层等待共用此值：tokenStore.sendMessageWithPromise 的帧级重试 + IP 闸门冷却。
export const RATE_LIMIT_RETRY_DEFAULT_MS = 20000;

export const getRateLimitRetryMs = () => {
  try {
    if (typeof localStorage === "undefined") return RATE_LIMIT_RETRY_DEFAULT_MS;
    const sec = Number(localStorage.getItem("rateLimitRetrySec"));
    if (!Number.isFinite(sec) || sec <= 0) return RATE_LIMIT_RETRY_DEFAULT_MS;
    return Math.min(600, Math.max(5, sec)) * 1000;
  } catch {
    return RATE_LIMIT_RETRY_DEFAULT_MS;
  }
};

// ===== 切 IP 恢复的错峰节奏（2026-11-08 收菜批量卡顿实锤修复）=====
// 事故复盘：`resumeAfterRateLimit` 曾用 Promise.all 在【同一毫秒】重建全部 WS，
// 并复用旧 roleToken / 旧 wsUrl（日志里 23:37:32.949 九条 ws.connect 时间戳相同、
// wsUrl 与首次完全一致），等于在新 IP 上瞬间又打一波 9 连登录 → 3 秒后
// 9 个 role_getroleinfo 全部再撞 200350「登录异常」，换 IP 白换。
// 修法：刷 token → 逐个错峰重建 → 快照等待者分批唤醒，避免「波状冲击」。
export const RATE_LIMIT_RESUME_PLAN = {
  /** 每个账号「刷新 token → 建连」之间的错峰间隔（ms） */
  staggerMs: 150,
  /** 每批唤醒的等待命令数（避免 9 个命令同一瞬间齐发） */
  wakeBatchSize: 3,
  /** 唤醒批与批之间的间隔（ms） */
  wakeGapMs: 250,
  /** 连接重建完成后留给握手 / 心跳同步的缓冲（ms） */
  settleMs: 3000,
};

/**
 * 把「点击换 IP 那一刻」的等待者按 wakeBatchSize 切成若干批。
 * 纯函数，便于单测；也保证只唤醒快照内的等待者，
 * 不会把「刚被唤醒又撞限流、重新入队」的命令反复唤醒成紧密循环。
 */
export const splitRateLimitResumeBatches = (
  items,
  batchSize = RATE_LIMIT_RESUME_PLAN.wakeBatchSize,
) => {
  const list = Array.from(items ?? []);
  const size = Math.max(1, Math.trunc(Number(batchSize) || 1));
  const batches = [];
  for (let i = 0; i < list.length; i += size) {
    batches.push(list.slice(i, i + size));
  }
  return batches;
};

// 统一连接类错误重试口径（2026-09-29 master 口径扩展）：
//   「除了 token 明确无效、服务器明确拒绝（业务错误码），其余连接失败类型
//   —— 无响应（超时）、断连、断网 —— 都应该重试，不应判死账号」。
//   背景：master 批量跑批时频繁切换 IP，断网/断连是常态而非异常。
//   分两层：
//   · 发送前失败（WebSocket未连接 / 连接已关闭）= 帧肯定没发出去 → 重发零
//     双执行风险 → 重试 3 次 × 5 秒，每次先重建连接；
//   · 请求超时（帧可能已执行、响应丢失）→ 重发有双执行风险 → 仅 1 次 × 3 秒，
//     重试前也重建连接（超时常伴随连接假死）。
//   限流（400340 等）由 tokenStore 统一控制器内部自愈（弹窗 + 每 5 秒重试 +
//   15 分钟上限），批量任务层平时收不到，无需在此处理。
export const OFFLINE_SEND_RETRY_MAX = 3;
export const OFFLINE_SEND_RETRY_DELAY_MS = 5000;
export const TIMEOUT_RETRY_DELAY_MS = 3000;
export const TIMEOUT_RETRY_MAX = 1;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function buildTenBatchPlan(total, batchSize = HELPER_BATCH_SIZE) {
  const safeTotal = Math.max(0, Math.trunc(Number(total) || 0));
  const safeBatchSize = Math.max(
    1,
    Math.trunc(Number(batchSize) || HELPER_BATCH_SIZE),
  );
  const fullBatches = Math.floor(safeTotal / safeBatchSize);
  const remainder = safeTotal % safeBatchSize;
  const plan = Array.from({ length: fullBatches }, () => safeBatchSize);

  if (remainder > 0) {
    plan.push(remainder);
  }

  return plan;
}

export function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error || "未知错误");
}

export function markRateLimitRetriesExhausted(error) {
  const retryError =
    error && typeof error === "object"
      ? error
      : new Error(getErrorMessage(error));
  retryError.rateLimitRetriesExhausted = true;
  return retryError;
}

export function getErrorDetails(error) {
  const details = [];
  const code = error?.code ?? error?.errorCode;
  const hint = error?.hint;
  const responseStatus = error?.response?.status;
  const responseCode = error?.response?.data?.code;

  if (code !== undefined && code !== null) {
    details.push(`code=${code}`);
  }

  if (responseStatus !== undefined && responseStatus !== null) {
    details.push(`httpStatus=${responseStatus}`);
  }

  if (
    responseCode !== undefined &&
    responseCode !== null &&
    responseCode !== code
  ) {
    details.push(`responseCode=${responseCode}`);
  }

  if (hint) {
    details.push(`hint=${hint}`);
  }

  details.push(`message=${getErrorMessage(error)}`);
  return details.join(" | ");
}

function getErrorSearchText(error) {
  return [
    getErrorMessage(error),
    error?.code,
    error?.errorCode,
    error?.response?.status,
    error?.response?.data?.code,
    error?.response?.data?.message,
    error?.response?.data?.hint,
  ]
    .filter((value) => value !== undefined && value !== null)
    .join(" ");
}

export function is400340Error(error) {
  return getErrorSearchText(error).includes("400340");
}

export function isRateLimitError(error) {
  if (error?.rateLimitRetriesExhausted) return false;

  const message = getErrorSearchText(error);

  return (
    is400340Error(error) ||
    message.includes("400312") ||
    message.includes("200400") ||
    message.includes("12400000") ||
    message.includes("429") ||
    // 🔴 200350「登录异常，请稍后再试」= 登录通道限流（2026-11-03 实锤：批量启动 2s
    //    即出现，切 IP 有效）。此前不在判定表 → role_getroleinfo 撞上后走「初始化失败
    //    → 再刷新 Token → 重连」恶性循环，越撞越死。
    message.includes("200350") ||
    message.includes("登录异常") ||
    message.includes("操作过快") ||
    message.includes("操作太快") ||
    message.includes("请求频繁") ||
    message.includes("过于频繁") ||
    message.includes("限流") ||
    message.includes("屏蔽")
  );
}

/**
 * 竞技场「拒绝入场」= 业务码 200020（「出了点小问题，请尝试重启游戏解决～」）。
 *
 * 服务端错误信封不保证带 code（营地排查时踩过），所以同时认：
 *   error.code / error.errorCode / 文本里的 200020 / 服务端文案「出了点小问题」。
 * ⚠️ 本函数只回答「是不是 200020」，不负责区分限流 —— 用 classifyArenaError。
 */
export function isArenaRejectedError(error) {
  const text = getErrorSearchText(error);
  return (
    Number(error?.code) === 200020 ||
    Number(error?.errorCode) === 200020 ||
    /\b200020\b/.test(text) ||
    text.includes("出了点小问题")
  );
}

/**
 * 竞技场错误三分（master 2026-11-06 口径）：
 *   "rate-limit" 打得太频繁（200400 / 400340 / 200350 / 429 …）→ **绝不跳过**，按限流等待重试；
 *   "rejected"   200020 没资格打 → 确定性拒绝，**立即跳过该账号本轮**，不重试、不进失败清单；
 *   "other"      其余错误 → 交给调用方按原逻辑处理（通常抛出标 failed）。
 *
 * 🔴 限流判定必须排在 200020 前面：宁可把「疑似限流的 200020」拿去重试，
 *    也不能把一个真正被限流、稍等就能打的号当成「不能打的号」跳过。
 */
export function classifyArenaError(error) {
  if (isRateLimitError(error)) return "rate-limit";
  if (isArenaRejectedError(error)) return "rejected";
  return "other";
}

/**
 * 竞技场入场统一编排（「一键打三次」与「一键/智能竞技场补齐」共用）。
 *
 * send() 发送 arena_startarea；返回 "ok" 表示入场成功，"skipped" 表示被 200020 拒绝、
 * 调用方应立即跳过该账号本轮（恢复阵容、标 completed、释放槽位）。
 * 限流按 getRateLimitRetryMs()（默认 20s）最多重试 maxRateLimitRetries 次；
 * 其它错误原样抛出，由调用方标 failed。shouldStop 命中时不再等待，直接抛。
 */
export async function enterArena({
  send,
  maxRateLimitRetries = 2,
  retryDelayMs,
  sleepFn = sleep,
  shouldStop,
  onRejected,
  onRateLimitRetry,
}) {
  const delayMs =
    Number(retryDelayMs) > 0 ? Number(retryDelayMs) : getRateLimitRetryMs();

  for (let attempt = 0; ; attempt += 1) {
    try {
      await send();
      return "ok";
    } catch (error) {
      const kind = classifyArenaError(error);
      if (kind === "rejected") {
        onRejected?.({ error, attempt });
        return "skipped";
      }
      if (
        kind !== "rate-limit" ||
        attempt >= maxRateLimitRetries ||
        shouldStop?.()
      ) {
        throw error;
      }
      onRateLimitRetry?.({
        error,
        attempt: attempt + 1,
        maxRateLimitRetries,
        delayMs,
      });
      await sleepFn(delayMs);
    }
  }
}

export async function runWithRateLimitRetry({
  execute,
  retryDelayMs,
  maxRetries = RATE_LIMIT_MAX_RETRIES,
  sleepFn = sleep,
  shouldRetry = isRateLimitError,
  onRetry,
}) {
  // 未显式传间隔时读可调参数（默认 20s，见 getRateLimitRetryMs）
  const delayMs =
    Number(retryDelayMs) > 0 ? Number(retryDelayMs) : getRateLimitRetryMs();
  // Infinity 表示不限次数（持续重试到成功为止）
  const retryLimit =
    maxRetries === Infinity
      ? Infinity
      : Number.isFinite(Number(maxRetries))
        ? Math.max(0, Math.trunc(Number(maxRetries)))
        : 0;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await execute();
    } catch (error) {
      if (attempt >= retryLimit || !shouldRetry(error)) {
        throw error;
      }

      onRetry?.({
        error,
        retryCount: attempt + 1,
        maxRetries: retryLimit,
      });
      await sleepFn(delayMs);
    }
  }
}

/**
 * Token 刷新（authuser / 刷新接口）失败是否应重试（master 2026-11-03 口径）：
 * 限流与连接类错误一律重试——切 IP 过程中的短暂断网是常态，不许判死账号；
 * 只有明确判死的场景（无刷新来源 / 无 BIN / 服务器明确拒绝业务）返回 false。
 * 判死名单由调用方按 reason 白名单处理，本函数只回答「可重试吗」。
 */
export function isRetryableRefreshError(error) {
  if (isRateLimitError(error)) return true;
  if (isConnectionError(error)) return true;

  const message = getErrorSearchText(error);
  // 🔴 登录限流的两种形态（2026-11-03 实锤）：authuser HTTP 200 但响应体无 roleToken
  //    （token.ts 已转为「登录限流：authuser 响应未返回 roleToken…」可识别错误），
  //    以及历史遗留的裸 TypeError 形态——一律可重试，不许判死。
  if (
    message.includes("authuser 响应未返回 roleToken") ||
    /reading ['"]roleToken['"]/.test(message)
  ) {
    return true;
  }
  // axios 的 "Network Error"（带空格，isConnectionError 的 "NetworkError" 匹配不到）
  // / AbortSignal.timeout 的 "aborted due to timeout"
  if (/network error|aborted due to timeout|timeouterror/i.test(message)) {
    return true;
  }
  // HTTP 5xx（网关抖动）：axios error 形态 或 刷新接口抛的 "请求失败: 5xx" 文案
  if (Number(error?.response?.status) >= 500) return true;
  if (/请求失败: ?5\d\d/.test(message)) return true;
  return false;
}

export function isWebSocketNotConnectedError(error) {
  return getErrorSearchText(error).includes("WebSocket未连接");
}

/** 「请求超时」= 帧发出后 timeoutMs 内没等到响应（xyzwWebSocket 超时器） */
export function isTimeoutError(error) {
  return getErrorMessage(error).includes("请求超时");
}

/**
 * 发送前失败（帧肯定没有发出去）：
 * - 「WebSocket未连接」= tokenStore.sendMessage 检查 connection 状态后拒绝；
 * - 「WebSocket 连接已关闭」= client.sendWithPromise 开头拒绝。
 * 这类错误重发零「双执行」风险，可放心多次重试（配合重建连接）。
 */
export function isOfflineSendError(error) {
  const message = getErrorMessage(error);
  return (
    message.includes("WebSocket未连接") ||
    message.includes("WebSocket 连接已关闭")
  );
}

/** 连接失败类错误总集：无响应（超时）/ 断连 / 断网 —— 按口径都应重试 */
export function isConnectionError(error) {
  if (isTimeoutError(error) || isOfflineSendError(error)) return true;

  const message = getErrorMessage(error);
  return (
    message.includes("连接超时") ||
    message.includes("Failed to fetch") ||
    message.includes("fetch failed") ||
    message.includes("NetworkError") ||
    message.includes("network error") ||
    message.includes("ENOTFOUND") ||
    message.includes("ECONNREFUSED") ||
    message.includes("ECONNRESET") ||
    message.includes("EHOSTUNREACH") ||
    message.includes("ENETUNREACH") ||
    message.includes("socket hang up")
  );
}

/**
 * 任务级「连接失败类」重试：execute 整体重跑（不是重发单帧）。
 * 适合任务级恢复——execute 内部会重新读进度/库存的任务（如金鱼消耗）重跑安全。
 * 非连接类错误（业务拒绝 / token 无效等）原样抛出；用户停止（shouldStop）后不再重试。
 */
export async function runWithConnectionRetry({
  execute,
  retryDelayMs = TIMEOUT_RETRY_DELAY_MS,
  maxRetries = TIMEOUT_RETRY_MAX,
  shouldStop,
  onRetry,
  sleepFn = sleep,
}) {
  const retryLimit = Number.isFinite(Number(maxRetries))
    ? Math.max(0, Math.trunc(Number(maxRetries)))
    : 0;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await execute();
    } catch (error) {
      if (attempt >= retryLimit || !isConnectionError(error) || shouldStop?.()) {
        throw error;
      }
      await onRetry?.({ error, retryCount: attempt + 1, maxRetries: retryLimit });
      if (shouldStop?.()) throw error;
      await sleepFn(retryDelayMs);
    }
  }
}

/** 兼容别名：早期只做超时重试时的函数名 */
export const runWithTimeoutRetry = runWithConnectionRetry;

/**
 * tokenStore 发送层的连接类错误自动重试（全站批量任务收口点）。
 * 返回包装后的 tokenStore，按错误类别分档：
 * - 发送前失败（WebSocket未连接 / 连接已关闭，帧未发出，零双执行风险）
 *   → 重建连接 → 最多 3 次 × 5 秒重发；
 * - 请求超时（帧可能已执行，双执行风险）→ 重建连接 → 仅 1 次 × 3 秒重发；
 * - 其他错误（业务拒绝 / token 无效等）原样抛出；shouldStop 为真立即放弃。
 * reconnect(tokenId) 由调用方注入（如 createWebSocketConnection），缺省仅等待。
 */
export function wrapTokenStoreWithConnectionRetry(tokenStore, options = {}) {
  const {
    onRetry,
    reconnect,
    shouldStop,
    sleepFn = sleep,
    offlineRetryDelayMs = OFFLINE_SEND_RETRY_DELAY_MS,
    offlineMaxRetries = OFFLINE_SEND_RETRY_MAX,
    timeoutRetryDelayMs = TIMEOUT_RETRY_DELAY_MS,
    timeoutMaxRetries = TIMEOUT_RETRY_MAX,
  } = options;

  const sendWithConnectionRetry = async (tokenId, cmd, params, timeout) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          params,
          timeout,
        );
      } catch (error) {
        const offline = isOfflineSendError(error);
        const retryable = isConnectionError(error);
        const maxRetries = offline ? offlineMaxRetries : timeoutMaxRetries;
        const delayMs = offline ? offlineRetryDelayMs : timeoutRetryDelayMs;

        if (attempt >= maxRetries || !retryable || shouldStop?.()) {
          throw error;
        }

        onRetry?.({
          tokenId,
          cmd,
          error,
          retryCount: attempt + 1,
          maxRetries,
          offline,
        });
        try {
          await reconnect?.(tokenId);
        } catch {
          /* 重连失败不阻断重试：下次重发会再尝试 */
        }
        await sleepFn(delayMs);
        if (shouldStop?.()) throw error;
      }
    }
  };

  return new Proxy(tokenStore, {
    get(target, property, receiver) {
      if (property === "sendMessageWithPromise") {
        return sendWithConnectionRetry;
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** 兼容别名：早期只做超时重试时的函数名 */
export const wrapTokenStoreWithTimeoutRetry = wrapTokenStoreWithConnectionRetry;

export async function runWithWebSocketReconnectRetry({
  execute,
  reconnect,
  maxRetries = 2,
  onRetry,
}) {
  const retryLimit = Number.isFinite(Number(maxRetries))
    ? Math.max(0, Math.trunc(Number(maxRetries)))
    : 0;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await execute();
    } catch (error) {
      if (
        !reconnect ||
        attempt >= retryLimit ||
        !isWebSocketNotConnectedError(error)
      ) {
        throw error;
      }

      const retryCount = attempt + 1;
      onRetry?.({ error, retryCount, maxRetries: retryLimit });
      await reconnect({ error, retryCount, maxRetries: retryLimit });
    }
  }
}

export function isModuleUnavailableError(error) {
  const message = getErrorSearchText(error);

  return (
    message.includes("200160") ||
    /模块(?:未|不)(?:开启|开放)|功能(?:未|不)(?:开启|开放)|尚未开放/.test(
      message,
    )
  );
}

export function isSkippableTaskError(error, task) {
  if (isModuleUnavailableError(error)) {
    return true;
  }

  const skipErrorCodes = task?.skipErrorCodes ?? [];
  const message = getErrorSearchText(error);

  return skipErrorCodes.some((code) => message.includes(String(code)));
}

export function getItemQuantity(roleInfo, itemId) {
  const item =
    roleInfo?.role?.items?.[itemId] ??
    roleInfo?.role?.items?.[String(itemId)] ??
    roleInfo?.items?.[itemId] ??
    roleInfo?.items?.[String(itemId)];

  const quantity = item?.quantity ?? item?.count ?? 0;
  const numericQuantity = Number(quantity);

  return Number.isFinite(numericQuantity) ? numericQuantity : 0;
}

function toFiniteNumber(value) {
  if (typeof value === "string") {
    value = value.replace(/,/g, "").trim();
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function pickNumericLeaf(value) {
  const directNumber = toFiniteNumber(value);

  if (directNumber !== null) {
    return directNumber;
  }

  if (!value || typeof value !== "object") {
    return null;
  }

  const preferredKeys = [
    "canClaim",
    "claimable",
    "available",
    "value",
    "amount",
    "quantity",
    "count",
    "num",
    "points",
    "score",
  ];

  for (const key of preferredKeys) {
    const number = toFiniteNumber(value[key]);

    if (number !== null) {
      return number;
    }
  }

  return null;
}

export function getClaimableBoxPoints(roleInfo) {
  const candidates = [
    roleInfo?.role?.boxPoint,
    roleInfo?.role?.boxPoints,
    roleInfo?.role?.box_point,
    roleInfo?.role?.box_points,
    roleInfo?.role?.boxPointReward,
    roleInfo?.role?.boxPointRewards,
    roleInfo?.role?.box_point_reward,
    roleInfo?.data?.role?.boxPoint,
    roleInfo?.data?.role?.boxPoints,
    roleInfo?.data?.role?.box_point,
    roleInfo?.data?.role?.box_points,
    roleInfo?.data?.role?.boxPointReward,
    roleInfo?.data?.role?.boxPointRewards,
    roleInfo?.data?.role?.box_point_reward,
    roleInfo?.boxPoint,
    roleInfo?.boxPoints,
    roleInfo?.box_point,
    roleInfo?.box_points,
    roleInfo?.boxPointReward,
    roleInfo?.boxPointRewards,
    roleInfo?.box_point_reward,
  ];

  for (const candidate of candidates) {
    const number = pickNumericLeaf(candidate);

    if (number !== null) {
      return Math.max(0, Math.trunc(number));
    }
  }

  const matches = [];
  const seen = new Set();
  const scan = (value, path = "", depth = 0) => {
    if (!value || typeof value !== "object" || depth > 5 || seen.has(value)) {
      return;
    }

    seen.add(value);

    for (const [key, child] of Object.entries(value)) {
      const nextPath = path ? `${path}.${key}` : key;

      if (/box[_-]?points?|box.*point|point.*box/i.test(key)) {
        const number = pickNumericLeaf(child);

        if (number !== null) {
          matches.push({ path: nextPath, number });
        }
      }

      scan(child, nextPath, depth + 1);
    }
  };

  scan(roleInfo);

  if (matches.length === 0) {
    return 0;
  }

  matches.sort((left, right) => {
    const leftClaimScore = /claim|available|reward/i.test(left.path) ? 1 : 0;
    const rightClaimScore = /claim|available|reward/i.test(right.path) ? 1 : 0;

    return rightClaimScore - leftClaimScore;
  });

  return Math.max(0, Math.trunc(matches[0].number));
}

export async function runBatchedGameCommand({
  tokenStore,
  tokenId,
  cmd,
  total,
  createParams,
  batchSize = HELPER_BATCH_SIZE,
  timeout = HELPER_COMMAND_TIMEOUT_MS,
  delayMs = HELPER_BATCH_DELAY_MS,
  retryDelayMs = HELPER_RETRY_DELAY_MS,
  maxRetries = HELPER_MAX_RETRIES,
  sleepFn = sleep,
  onProgress,
}) {
  const plan = buildTenBatchPlan(total, batchSize);
  let completed = 0;

  for (const [index, batchAmount] of plan.entries()) {
    for (let attempt = 0; ; attempt++) {
      try {
        await tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          createParams(batchAmount),
          timeout,
        );
        break;
      } catch (error) {
        if (attempt >= maxRetries || !isRateLimitError(error)) {
          throw error;
        }

        await sleepFn(retryDelayMs * (attempt + 1));
      }
    }

    completed += batchAmount;
    onProgress?.({
      batchIndex: index + 1,
      batchCount: plan.length,
      batchAmount,
      completed,
      total: Math.max(0, Math.trunc(Number(total) || 0)),
    });

    if (delayMs > 0 && index < plan.length - 1) {
      await sleepFn(delayMs);
    }
  }

  return { batchCount: plan.length, completed };
}

export async function runInventoryVerifiedGameCommand({
  tokenStore,
  tokenId,
  cmd,
  itemId,
  total,
  createParams,
  queryInventory,
  batchSize = HELPER_BATCH_SIZE,
  timeout = HELPER_COMMAND_TIMEOUT_MS,
  delayMs = HELPER_BATCH_DELAY_MS,
  retryDelayMs = HELPER_RETRY_DELAY_MS,
  maxRetries = HELPER_MAX_RETRIES,
  sleepFn = sleep,
  onProgress,
}) {
  const targetTotal = Math.max(0, Math.trunc(Number(total) || 0));
  const initialRoleInfo = await queryInventory();
  let currentCount = getItemQuantity(initialRoleInfo, itemId);

  if (currentCount < targetTotal) {
    throw new Error(`库存不足：当前 ${currentCount}，需要 ${targetTotal}`);
  }

  const initialCount = currentCount;
  let verifiedConsumed = 0;
  let verificationIndex = 0;

  while (verifiedConsumed < targetTotal) {
    verificationIndex += 1;
    const remaining = targetTotal - verifiedConsumed;
    const beforeCount = currentCount;
    const plan = buildTenBatchPlan(remaining, batchSize);
    let attemptedAmount = 0;
    let lastStageError = null;

    for (const [index, batchAmount] of plan.entries()) {
      for (let attempt = 0; ; attempt++) {
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            cmd,
            createParams(batchAmount),
            timeout,
          );
          break;
        } catch (error) {
          lastStageError = error;

          if (attempt < maxRetries && isRateLimitError(error)) {
            await sleepFn(retryDelayMs * (attempt + 1));
            continue;
          }

          break;
        }
      }

      attemptedAmount += batchAmount;

      if (delayMs > 0 && index < plan.length - 1) {
        await sleepFn(delayMs);
      }
    }

    const roleInfo = await queryInventory();
    currentCount = getItemQuantity(roleInfo, itemId);
    const totalConsumed = Math.max(0, initialCount - currentCount);
    const consumed = totalConsumed - verifiedConsumed;

    if (consumed <= 0) {
      const errorSuffix = lastStageError
        ? `，最近错误：${getErrorMessage(lastStageError)}`
        : "";
      throw new Error(`库存未变化：${cmd} 本次没有消耗道具${errorSuffix}`);
    }

    verifiedConsumed = totalConsumed;
    onProgress?.({
      batchIndex: verificationIndex,
      batchAmount: attemptedAmount,
      consumed,
      completed: Math.min(verifiedConsumed, targetTotal),
      total: targetTotal,
      beforeCount,
      afterCount: currentCount,
    });

    if (verifiedConsumed < targetTotal && delayMs > 0) {
      await sleepFn(delayMs);
    }
  }

  return {
    completed: targetTotal,
    finalCount: currentCount,
    initialCount,
  };
}

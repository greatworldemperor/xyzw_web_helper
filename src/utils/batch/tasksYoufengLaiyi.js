/**
 * 「机巧化龙」临时活动批量任务（换皮轮换第 2 期；2026-11-13 首期「机巧化龙」接入）
 *
 * 🔴 2026-12-12 换皮轮换：机巧化龙 → 机巧化龙。协议命令集与响应结构完全同构，
 * 仅活动 ID / 道具 ID / 累计奖档位变化（偏移规律见下方常量区注释）。
 * 历史证据与常量沿革见 git log 与 `docs/kb/activity-youfenglaiyi.md`。
 *
 * 本期协议证据：`local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-12T10-36-05-343Z.jsonl`
 * （runtime-analysis jsonl 157 帧 / SEND 61，9724服 世界国皇帝-0-130301444；
 *   skill `xyzw-protocol-re` 解码，SEND **58/58 逐字节精确、0 失败**，另 3 帧明文心跳）
 * 关键实证：**补签到 `patchDay:1` = 补昨天、`patchDay:0` = 当天**（master 漏签场景），
 * 抓包顺序先 1 后 0；战令 actId 2612111；礼包 goodsId 26121141；累计奖 135~138。
 *
 * ## 活动 ID（前缀 261211x，抓包实证，下期轮换改顶部常量即可）
 *
 * | 动作 | 命令 | 参数 | 产出 |
 * |---|---|---|---|
 * | 签到/补签 | `activity_claimsignreward` | `{activityId:2612115, patchDay:1\|0}` | 当天券 5299 ×10；补签给金币 1001 ×30 |
 * | 免费礼包 | `activity_commonbuygoods` | `{goodsId:26121141}` | 券 5299 ×1 |
 * | 战令查询 | `activity_warorderget` | `{actId:2612111}` | complete / taskClaimed / rewardClaimed |
 * | 战令任务 | `activity_warordertaskclaim` | `{actId:2612111, missionId}` | 5298 ×500（每日）/ ×800（周 142/143） |
 * | 战令等级奖 | `activity_warorderrewardclaim` | `{actId:2612111}` | 券 5299 ×7 + 金币 10002 ×400（本期首帧实证） |
 * | 抽奖 | `activity_lottery` | `{times:1\|10}` | 扣券 5299；响应带回余券 + lotteryNum |
 * | 累计抽奖奖 | `activity_claimlotterycumulative` | `{id:135~138}` | 券 5299 ×1（138 额外 5301 ×2） |
 *
 * 战令任务 missionId = actId×100 + 序号：每日 01~05、周任务 41~59。
 * 🔴 `complete` / `taskClaimed` 的键是 missionId 的**字符串**（BON map 解码即如此）。
 *
 * ## 关键闭环（必须多轮，跑一遍会漏）
 *
 * 抽奖推进战令 `complete`（本期实证：抽 1 次 → 103/104/105 与 142~159 全从 0 变 1）
 * → 解锁更多任务 → 涨 5298 → 解锁等级奖励 → 又产券 → 再抽。
 * 所以外层按「战令任务 → 等级奖励 → 累计奖励 → 抽奖抽干」反复转，**零进展才停**。
 *
 * ## 实现口径
 *
 * - 所有命令与响应映射项目里**已注册**（逍遥津 / 周年庆沉淀），零协议层改动。
 * - 券余额以服务端响应的 `role.items["5299"].quantity` 绝对快照为准；
 *   起始值用 `role_getroleinfo` 读一次，读不到按 0 处理（后续响应会纠正）。
 * - 十连优先，尾数**逐张单抽**（`times` 只发 1 或 10，二者抓包实证）。
 * - 累计奖励档位以抓包实证 id=68 为中心**双向宽扫**，连续 3 档不可领即停；
 *   已领 id 跨轮累积避免重发；门槛随抽奖次数增长，失败的档下轮还会再试。
 * - 已领 / 未达成 / 活动未开 / 200020 都算 benign，不记失败、不打断其它账号。
 * - 限流(400340) 立即停本账号；超时/断连走「刷新 Token + 重建 WSS」重发。
 * - 连接生命周期与其它临时活动同口径：ensureConnection → finally close + releaseSlot。
 */

import {
  getErrorMessage,
  isConnectionError,
  isRateLimitError as isProjectRateLimitError,
} from "../helperTaskRunner.js";
import {
  classifyClaimError,
  readItemQuantity,
  rewardText,
} from "./tasksAnnBoss.js";

const nowText = () => new Date().toLocaleTimeString();
const errorText = (error) =>
  String(error?.error || error?.message || error || "");

// ── 常量（抓包实证）────────────────────────────────────────────────────────────
//
// 🔴 2026-12-12 换皮轮换：机巧化龙 → 机巧化龙。
//    活动 ID 全部 +980（2611131→2612111、2611135→2612115、2611134→2612114），
//    goodsId 全部 +98000（26111341→26121141），道具 ID 全部 +4（5294→5298、
//    5295→5299、5296→5300、5297→5301），累计奖档位无偏移规律（本期实证 135~138）。
//    证据：local-data/youfenglaiyi/jiqiaohualong/（SEND 58/58 逐字节精确）。

/** 签到活动实例 ID */
export const YF_SIGN_ACTIVITY_ID = 2612115;

/** 免费礼包 goodsId（对应 commonActivityInfo 2612114） */
export const YF_GIFT_GOODS_ID = 26121141;

/** 战令活动实例 ID */
export const YF_WARORDER_ACT_ID = 2612111;

/** 抽奖券 / 战令积分 道具 ID */
export const YF_TICKET_ITEM_ID = 5299;
export const YF_POINT_ITEM_ID = 5298;

/**
 * 签到 patchDay 序列：实证 `patchDay:1` = 补昨天、`patchDay:0` = 当天
 * （12-12 抓包 10:34:35 补签 / 10:34:37 当天，master 漏签场景）。
 * 已签的天数服务端 benign 拒绝，固定按序发两条，幂等。
 */
export const YF_SIGN_PATCH_DAYS = Object.freeze([1, 0]);

/** 战令任务序号：每日 01~05，周任务 41~59 */
export const YF_DAILY_MISSION_SEQS = Object.freeze([1, 2, 3, 4, 5]);
export const YF_WEEK_MISSION_SEQS = Object.freeze(
  Array.from({ length: 19 }, (_, i) => 41 + i),
);

/** missionId = actId×100 + 序号 */
export const YF_ALL_MISSION_IDS = Object.freeze(
  [...YF_DAILY_MISSION_SEQS, ...YF_WEEK_MISSION_SEQS].map(
    (seq) => YF_WARORDER_ACT_ID * 100 + seq,
  ),
);

/** 累计抽奖奖励：本期实证 135~138（12-12 抓包，抽 24 次后可领），双向宽扫 */
export const YF_CUMULATIVE_CENTER_ID = 135;
export const YF_CUMULATIVE_SCAN_RADIUS = 30;
export const YF_CUMULATIVE_STOP_FAILS = 3;

/** 抽奖批次（抓包实证 times=1 / 10） */
export const YF_LOTTERY_TEN = 10;

/** 保险丝：外层轮数 / 单轮等级奖励档数 / 单轮抽奖请求数 */
export const YF_MAX_ROUNDS = 8;
export const YF_MAX_LEVEL_CLAIMS = 30;
export const YF_MAX_DRAW_REQUESTS = 200;

/** 相邻两帧间隔（ms）：比手点快，但不连发 */
const ACTION_DELAY_MS = 350;

/**
 * 累计抽奖奖励的宽扫序列：68, 67, 69, 66, 70, …
 *
 * 以实证档位为中心向两侧扩散，而不是从 1 开始 —— 本期最小档位未知，
 * 从 1 起扫会先撞上一堆不存在的档；「遇第一个失败即 break」也会漏掉 68。
 * 改为**连续 N 档失败才停**，既能覆盖 68 两侧的档，又不会无限发无效帧。
 */
export function listCumulativeScanIds(
  center = YF_CUMULATIVE_CENTER_ID,
  radius = YF_CUMULATIVE_SCAN_RADIUS,
) {
  const ids = [];
  for (let offset = 0; offset <= radius; offset += 1) {
    if (offset === 0) {
      ids.push(center);
    } else {
      ids.push(center - offset);
      ids.push(center + offset);
    }
  }
  return ids.filter((id) => id >= 1);
}

/** 从战令查询响应里取本活动快照（响应体即 body，见 tasksAnnWeek） */
export function pickWarOrderInfo(response, actId = YF_WARORDER_ACT_ID) {
  return (
    response?.activity?.warOrderActivityInfo?.[String(actId)] ||
    response?.warOrderActivityInfo?.[String(actId)] ||
    null
  );
}

/** 挑出「已达标且未领取」的任务；complete / taskClaimed 键是字符串 */
export function listClaimableMissions(info, missionIds = YF_ALL_MISSION_IDS) {
  if (!info) return [];
  const complete = info.complete || {};
  const claimed = info.taskClaimed || {};
  return missionIds.filter((missionId) => {
    const key = String(missionId);
    if (claimed[key] === true) return false;
    return Number(complete[key] ?? 0) >= 1;
  });
}

export function createTasksYoufengLaiyi(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    connectionQueue,
    batchSettings,
    tokenStore,
    reconnectWithFreshToken,
    addLog,
    message,
    currentRunningTokenId,
  } = deps;

  const log = (tokenName, text, type = "info") =>
    addLog({ time: nowText(), message: `${tokenName} ${text}`, type });

  const sleep = (ms) =>
    new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

  /** 相邻帧间隔；测试可注入 0 加速，生产默认 350ms */
  const actionDelay = () => {
    const injected = Number(deps.youfengActionDelayMs);
    return Number.isFinite(injected) && injected >= 0
      ? injected
      : ACTION_DELAY_MS;
  };

  /** 带「刷新 Token + 重建 WSS 后重发」的发送（与 tasksAnnDaily 同款） */
  const send = async (tokenId, tokenName, cmd, params, label, timeout = 8000) => {
    for (let round = 0; ; round += 1) {
      try {
        return await tokenStore.sendMessageWithPromise(
          tokenId,
          cmd,
          params,
          timeout,
        );
      } catch (error) {
        if (
          shouldStop.value ||
          round >= 2 ||
          !isConnectionError(error) ||
          isProjectRateLimitError(error)
        ) {
          throw error;
        }
        log(
          tokenName,
          `${label}失败（${getErrorMessage(error)}），强制刷新Token并重建WSS后重试（第${round + 1}/2次）`,
          "warning",
        );
        await reconnectWithFreshToken?.(tokenId, `${label}失败（第${round + 1}次）`);
      }
    }
  };

  /**
   * 统一错误归类。
   * @returns {boolean} true = 触发限流，需立即停本账号
   */
  const handleError = (ctx, tokenName, error, label) => {
    const kind = classifyClaimError(error);
    if (kind === "ratelimit") {
      ctx.rateLimited = true;
      log(tokenName, `触发限流(400340)，${label}停止，下次再跑`, "warning");
      return true;
    }
    if (kind === "benign") {
      log(tokenName, `${label}已领取 / 未开放，跳过`);
    } else if (kind === "boundary") {
      log(tokenName, `${label}当前不可领（未达标或已解锁完），跳过`);
    } else {
      log(tokenName, `${label}失败：${errorText(error)}`, "error");
      ctx.hardFailed = true;
    }
    return false;
  };

  /** 响应里的 role.items[5299].quantity 是绝对快照，随时纠正本地余额 */
  const updateBalance = (ctx, response) => {
    const quantity = readItemQuantity(response, YF_TICKET_ITEM_ID);
    if (quantity !== null) ctx.balance = quantity;
  };

  /** 起始券余额：role_getroleinfo 读一次，读不到按 0（后续响应会纠正） */
  const readTicketBalance = async (tokenId, tokenName) => {
    try {
      const response =
        typeof tokenStore.sendGetRoleInfo === "function"
          ? await tokenStore.sendGetRoleInfo(tokenId, {})
          : await tokenStore.sendMessageWithPromise(
              tokenId,
              "role_getroleinfo",
              {},
              8000,
            );
      const quantity = readItemQuantity(response, YF_TICKET_ITEM_ID);
      return quantity === null ? 0 : quantity;
    } catch (error) {
      log(
        tokenName,
        `读取抽奖券(${YF_TICKET_ITEM_ID})余额失败：${errorText(error)}，按 0 起步`,
        "warning",
      );
      return 0;
    }
  };

  /** 1) 每日签到：固定按 [补昨天(1), 当天(0)] 顺序发，已签的天数 benign 跳过（幂等） */
  const claimSign = async (ctx, tokenId, tokenName) => {
    let claimed = 0;
    for (const patchDay of YF_SIGN_PATCH_DAYS) {
      if (shouldStop.value || ctx.rateLimited) break;
      const label =
        patchDay === 0 ? "机巧化龙签到(当天)" : `机巧化龙补签到(${patchDay}天前)`;
      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_claimsignreward",
          { activityId: YF_SIGN_ACTIVITY_ID, patchDay },
          label,
        );
        updateBalance(ctx, response);
        log(tokenName, `${label}成功（${rewardText(response)}）`, "success");
        claimed += 1;
      } catch (error) {
        handleError(ctx, tokenName, error, label);
        if (ctx.rateLimited) break;
      }
      await sleep(actionDelay());
    }
    ctx.stats.sign += claimed;
    return claimed;
  };

  /** 2) 免费礼包（goodsId 26121141，服务端 record[26121141]=1 表示已领） */
  const claimGift = async (ctx, tokenId, tokenName) => {
    try {
      const response = await send(
        tokenId,
        tokenName,
        "activity_commonbuygoods",
        { goodsId: YF_GIFT_GOODS_ID },
        "机巧化龙免费礼包",
      );
      updateBalance(ctx, response);
      log(tokenName, `免费礼包领取成功（${rewardText(response)}）`, "success");
      ctx.stats.gift += 1;
      return 1;
    } catch (error) {
      handleError(ctx, tokenName, error, "免费礼包");
      return 0;
    }
  };

  /** 3) 战令任务：按 complete>=1 && !taskClaimed 发请求，不发无效帧 */
  const claimTasks = async (ctx, tokenId, tokenName, info) => {
    const claimables = listClaimableMissions(info);
    if (claimables.length === 0) return 0;

    let count = 0;
    for (const missionId of claimables) {
      if (shouldStop.value || ctx.rateLimited) break;
      const seq = String(missionId).slice(-2);
      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_warordertaskclaim",
          { actId: YF_WARORDER_ACT_ID, missionId },
          `机巧化龙战令任务 ${seq}`,
        );
        count += 1;
        ctx.stats.tasks += 1;
        log(
          tokenName,
          `战令任务 ${seq} 领取成功（${rewardText(response)}）`,
          "success",
        );
      } catch (error) {
        if (handleError(ctx, tokenName, error, `战令任务 ${seq}`)) break;
      }
      await sleep(actionDelay());
    }
    return count;
  };

  /**
   * 4) 战令等级奖励：一次调用领一档（rewardClaimed 递增 1281→1282→1283），
   *    循环到「响应里 rewardClaimed 键数不再增长」或服务度拒绝。
   */
  const claimLevelRewards = async (ctx, tokenId, tokenName, knownKeys) => {
    let count = 0;
    for (
      let i = 0;
      i < YF_MAX_LEVEL_CLAIMS && !shouldStop.value && !ctx.rateLimited;
      i += 1
    ) {
      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_warorderrewardclaim",
          { actId: YF_WARORDER_ACT_ID },
          "机巧化龙战令等级奖励",
        );
        updateBalance(ctx, response);
        count += 1;
        ctx.stats.levels += 1;
        log(
          tokenName,
          `战令等级奖励第 ${count} 档领取成功（${rewardText(response)}）`,
          "success",
        );
        const nextInfo = pickWarOrderInfo(response);
        const nextKeys = Object.keys(nextInfo?.rewardClaimed || {}).length;
        if (nextInfo && nextKeys <= knownKeys) {
          log(tokenName, "战令等级奖励已无可领新档，扫档到此为止");
          break;
        }
        if (nextInfo) knownKeys = nextKeys;
      } catch (error) {
        if (handleError(ctx, tokenName, error, "战令等级奖励")) break;
        break; // 未解锁 / 已领完：本轮等级奖励到此为止
      }
      await sleep(actionDelay());
    }
    return count;
  };

  /**
   * 5) 累计抽奖奖励：以 68 为中心双向宽扫，连续 3 档不可领即停。
   *    已领 id 记在 ctx.claimedCumulativeIds（跨轮累积，避免重发）。
   */
  const claimCumulative = async (ctx, tokenId, tokenName) => {
    let count = 0;
    let consecutiveFails = 0;

    for (const id of listCumulativeScanIds()) {
      if (shouldStop.value || ctx.rateLimited) break;
      if (ctx.claimedCumulativeIds.has(id)) continue;

      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_claimlotterycumulative",
          { id },
          `机巧化龙累计抽奖奖励 第${id}档`,
        );
        ctx.claimedCumulativeIds.add(id);
        consecutiveFails = 0;
        count += 1;
        ctx.stats.cumulatives += 1;
        updateBalance(ctx, response);
        log(
          tokenName,
          `累计抽奖奖励 第${id}档领取成功（${rewardText(response)}，余券 ${ctx.balance}）`,
          "success",
        );
      } catch (error) {
        const kind = classifyClaimError(error);
        if (kind === "ratelimit") {
          handleError(ctx, tokenName, error, `累计抽奖奖励 第${id}档`);
          break;
        }
        if (kind === "benign") {
          // 服务端说「已领过」但本地没记 → 记下来继续看下一档，不算失败
          // ⚠️ 不能直接 continue（会跳过末尾 sleep 变成连发）
          ctx.claimedCumulativeIds.add(id);
          await sleep(actionDelay());
          continue;
        }
        consecutiveFails += 1;
        if (consecutiveFails >= YF_CUMULATIVE_STOP_FAILS) {
          log(tokenName, `累计抽奖奖励扫档到此为止（连续 ${consecutiveFails} 档不可领）`);
          break;
        }
      }
      await sleep(actionDelay());
    }
    return count;
  };

  /** 6) 抽奖抽干：十连优先，尾数逐张单抽；券余额始终以响应快照为准 */
  const runLottery = async (ctx, tokenId, tokenName) => {
    let draws = 0;
    for (
      let i = 0;
      i < YF_MAX_DRAW_REQUESTS &&
      !shouldStop.value &&
      !ctx.rateLimited &&
      ctx.balance > 0;
      i += 1
    ) {
      const times = ctx.balance >= YF_LOTTERY_TEN ? YF_LOTTERY_TEN : 1;
      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_lottery",
          { times },
          "机巧化龙抽奖",
          10000,
        );
        draws += times;
        ctx.stats.draws += times;
        const fromResponse = readItemQuantity(response, YF_TICKET_ITEM_ID);
        ctx.balance =
          fromResponse !== null
            ? fromResponse
            : Math.max(0, ctx.balance - times);
        log(
          tokenName,
          `抽奖 ×${times}：${rewardText(response)}（余券 ${ctx.balance}）`,
          "success",
        );
      } catch (error) {
        if (classifyClaimError(error) === "ratelimit") {
          handleError(ctx, tokenName, error, "抽奖");
          break;
        }
        // 券不足 / 活动未开 / 其它：干净停，不重试风暴
        log(tokenName, `抽奖 ×${times} 停止：${errorText(error)}`, "warning");
        break;
      }
      await sleep(actionDelay());
    }
    return draws;
  };

  /** 单账号：一次性奖励 + 多轮闭环，跑到零进展为止 */
  const runForToken = async ({ tokenId, token }) => {
    const tokenName = token?.name || tokenId;
    const ctx = {
      balance: await readTicketBalance(tokenId, tokenName),
      rateLimited: false,
      hardFailed: false,
      claimedCumulativeIds: new Set(),
      stats: { sign: 0, gift: 0, tasks: 0, levels: 0, cumulatives: 0, draws: 0 },
    };

    log(tokenName, `抽奖券(${YF_TICKET_ITEM_ID}) 起始余额 ${ctx.balance}`);

    // 一次性动作只在开头做一次（重复发只会吃 benign 拒绝）
    await claimSign(ctx, tokenId, tokenName);
    await sleep(actionDelay());
    if (!shouldStop.value && !ctx.rateLimited) {
      await claimGift(ctx, tokenId, tokenName);
      await sleep(actionDelay());
    }

    for (
      let round = 1;
      round <= YF_MAX_ROUNDS && !shouldStop.value && !ctx.rateLimited;
      round += 1
    ) {
      let progress = 0;

      let info = null;
      try {
        const snapshot = await send(
          tokenId,
          tokenName,
          "activity_warorderget",
          { actId: YF_WARORDER_ACT_ID },
          "机巧化龙战令查询",
        );
        info = pickWarOrderInfo(snapshot);
        if (!info) {
          log(tokenName, "无战令状态（活动未开或本期不存在），跳过后续轮次", "warning");
          break;
        }
      } catch (error) {
        if (handleError(ctx, tokenName, error, "战令查询")) break;
        break;
      }
      await sleep(actionDelay());

      const knownKeys = Object.keys(info.rewardClaimed || {}).length;
      progress += await claimTasks(ctx, tokenId, tokenName, info);
      if (shouldStop.value || ctx.rateLimited) break;
      progress += await claimLevelRewards(ctx, tokenId, tokenName, knownKeys);
      if (shouldStop.value || ctx.rateLimited) break;
      progress += await claimCumulative(ctx, tokenId, tokenName);
      if (shouldStop.value || ctx.rateLimited) break;
      progress += await runLottery(ctx, tokenId, tokenName);

      log(tokenName, `第 ${round}/${YF_MAX_ROUNDS} 轮：新增 ${progress} 项，余券 ${ctx.balance}`);
      if (progress <= 0) break; // 零进展 = 已跑干净
    }

    const s = ctx.stats;
    log(
      tokenName,
      `机巧化龙完成：签到 ${s.sign} / 礼包 ${s.gift} / 战令任务 ${s.tasks} / ` +
        `等级奖 ${s.levels} / 累计奖 ${s.cumulatives} / 抽奖 ${s.draws} 次，余券 ${ctx.balance}`,
      "success",
    );
    return ctx;
  };

  /** 批量：对所有选中账号并发跑「机巧化龙一键全套」 */
  const batchYoufengAll = async () => {
    if (selectedTokens.value.length === 0) {
      message.warning("请先选择账号");
      return;
    }

    isRunning.value = true;
    shouldStop.value = false;
    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const taskPromises = selectedTokens.value.map(async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((item) => item.id === tokenId);
      const tokenName = token?.name || tokenId;

      try {
        addLog({
          time: nowText(),
          message: `=== 开始「机巧化龙」一键全套: ${tokenName} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);
        const ctx = await runForToken({ tokenId, token });
        tokenStatus.value[tokenId] = ctx.hardFailed ? "failed" : "completed";
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        log(tokenName, `机巧化龙失败：${errorText(error)}`, "error");
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: nowText(),
          message: `${tokenName} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });

    await Promise.all(taskPromises);

    currentRunningTokenId.value = null;
    isRunning.value = false;
    shouldStop.value = false;
    message.success("机巧化龙一键全套结束");
  };

  return { batchYoufengAll };
}

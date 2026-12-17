/**
 * 机巧化龙 · 收尾 + 小号收尾（临时活动批量任务；2026-11-19 首期「有凤来仪」接入，12-12 换皮更新）
 *
 * 🔴 2026-12-12 换皮轮换（有凤来仪 → 机巧化龙）本期证据：
 * `local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-12T10-36-05-343Z.jsonl`
 * （157 帧 / SEND 61，9724服 世界国皇帝-0-130301444，SEND **58/58 逐字节精确、0 失败**）
 * 本期实证变化：战令 actId 2612111；道具 5299(券)/5300(A材料)/5301(B材料)；
 * 累计奖档位 135~138（抽 24 次后可领）；战令任务**本期领了 101~105/142/143 共 7 条**
 * （全部 complete>=1 且未领）⇒ 战令段从「单条 261113151」改为**按状态领取**；
 * 兑换B activityId **2612113 实证**（runtime 埋点 LaborFestivalId），兑换A 2612116 /
 * 两笔 goodsId 261211606 / 261211302 为**同构推测**（服务端拒绝即 benign 跳过）。
 *
 * ── 以下为上期（有凤来仪 11-19）的原始时序证据，供对照 ──
 *
 * 协议证据：`local-data/youfenglaiyi/xyzw-runtime-wss-2026-11-19T15-29-30-052Z.jsonl`
 * （runtime-analysis jsonl 107 帧 / SEND 47，9738服 momo381-1；
 *   skill `xyzw-protocol-re` 全量解码，SEND **39/39 逐字节精确、0 失败**，
 *   另 8 帧是 1 字节明文心跳）
 *
 * ## 上期抓包实证的收尾时序（master 手动操作，北京时间 15:27:56~15:29:19）
 *
 *   ① 累计抽奖奖 11 档：`activity_claimlotterycumulative {id:72..82 连续}`
 *      每档 = 券 5295 ×1~2 + 材料 5297 ×2~5；id 77/82 额外 1013 ×5
 *   ② 抽奖：`activity_lottery {times:10}` + 4 次 `{times:1}`（券 14→0）
 *   ③ 再领 1 档：`{id:82}`（抽完又解锁）
 *   ④ 战令：`warorderget{2611131}` → `taskclaim{missionId:261113151}` → `rewardclaim{2611131}`
 *      🔴 只领 151：快照里 141~150 已领，152~159 虽 complete=107 但门槛更高会拒
 *   ⑤ 打关卡：`fight_endlevel{levelId:4884,...}` → `fight_startlevel{}`（本任务**不自动化**，见下）
 *   ⑥ 兑换A：`activity_exchange {activityId:2611136, goodsId:261113606, quantity:2}`
 *      → 道具 1023 ×20（耗材料 5296 ×2，每份 1 个）
 *   ⑦ 抽奖 ×3（兑换后又产券）
 *   ⑧ 兑换B：`activity_exchange {activityId:2611133, goodsId:261113302, quantity:9}`
 *      → 道具 15001 ×45000（耗材料 5297 ×45，每份 5 个）
 *   ⑨ 再打关卡 levelId 4885 → 金币 438500 + 道具 2002 ×1
 *
 * ## 为什么打关卡不做（master 口径：先做确定的，别冒进）
 *
 * 抓包里 `fight_endlevel` 带 32 位 `outputCode`（本地战斗模拟结果）且**先于**
 * `fight_startlevel`，意味着当前关 battleData 在抓包窗口外、拿不到；
 * 项目虽有 `src/utils/pushLevel/` 能合成战报，但顺序对不上且属真实战斗提交，
 * 失败会卡进度。本期 12-12 抓包同样只有一组 fight（levelId 9070，isFailed:true 也能结算），
 * 结论不变：打关卡保持手动（按钮文案与日志已注明）。
 *
 * ## 实现口径
 *
 * - 🔴 **独立按钮，不动原「机巧化龙·一键全套」**（`tasksYoufengLaiyi.js` 同批换皮）。
 * - 所有命令与响应映射项目里已注册（`activity_claimlotterycumulative` /
 *   `activity_lottery` / `activity_exchange` / `activity_warorder*`），零协议层改动。
 * - 券/材料余额以服务端 `role.items[itemId].quantity` 绝对快照为准，
 *   起始读一次 `role_getroleinfo`，之后全程用各响应快照纠正。
 * - 累计奖从本期实证的 **135** 起连续试，连续 3 档不可领即停，
 *   已领 id 跨轮累积避免重发；抽奖后重扫（上期实证 82 是抽奖后解锁的）。
 * - 兑换数量按材料余额算：A = floor(5300/1)，B = floor(5301/5)，
 *   各有保险丝上限；0 材料就跳过，不发无效帧。
 * - 已领 / 未达成 / 活动未开 / 200020 都算 benign；限流 400340 立即停本账号；
 *   超时/断连走「刷新 Token + 重建 WSS」重发。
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

// ── 常量（抓包实证；2026-12-12 换皮轮换：机巧化龙 → 机巧化龙，见 tasksYoufengLaiyi 头注释）──

/** 战令活动实例 ID / 战令任务按状态领取（complete>=1 且未领，本期实证 101~105/142/143） */
export const YF_FINISH_WARORDER_ACT_ID = 2612111;
/** 战令任务序号全集（每日 01~05 + 周 41~59），按 complete/taskClaimed 过滤 */
export const YF_FINISH_MISSION_SEQS = Object.freeze([
  1, 2, 3, 4, 5,
  ...Array.from({ length: 19 }, (_, i) => 41 + i),
]);
/** missionId = actId×100 + 序号 */
export const YF_FINISH_MISSION_IDS = Object.freeze(
  YF_FINISH_MISSION_SEQS.map((seq) => YF_FINISH_WARORDER_ACT_ID * 100 + seq),
);

/** 累计抽奖奖：本期实证 135~138（12-12 抓包，抽 24 次后可领），连续递增；保险丝上界 */
export const YF_FINISH_CUMULATIVE_START_ID = 135;
export const YF_FINISH_CUMULATIVE_MAX_ID = 200;
export const YF_FINISH_CUMULATIVE_STOP_FAILS = 3;

/** 道具 ID：抽奖券 / 兑换A材料 / 兑换B材料（本期 5299 / 5300 / 5301，旧期 5295/5296/5297） */
export const YF_FINISH_TICKET_ITEM_ID = 5299;
export const YF_FINISH_EXCHANGE_A_ITEM_ID = 5300;
export const YF_FINISH_EXCHANGE_B_ITEM_ID = 5301;

/**
 * 兑换 A：activityId 2612116 / goodsId 261211606 —— ✅ **12-17 抓包实证**
 * （`quantity:1` → 产出 1023 ×10，耗 5300 ×1；12-12 的同构推测全部命中）。
 */
export const YF_FINISH_EXCHANGE_A_ACTIVITY_ID = 2612116;
export const YF_FINISH_EXCHANGE_A_GOODS_ID = 261211606;
export const YF_FINISH_EXCHANGE_A_COST = 1;
export const YF_FINISH_EXCHANGE_A_MAX_QTY = 20;

/**
 * 兑换 B：activityId 2612113 / goodsId 261211302 —— ✅ **12-17 抓包实证**
 * （`quantity:1` → 产出 15001 ×5000，耗 5301 ×5）。
 */
export const YF_FINISH_EXCHANGE_B_ACTIVITY_ID = 2612113;
export const YF_FINISH_EXCHANGE_B_GOODS_ID = 261211302;
export const YF_FINISH_EXCHANGE_B_COST = 5;
export const YF_FINISH_EXCHANGE_B_MAX_QTY = 20;

/**
 * 兑换 C：activityId 2612113 / goodsId 261211303 —— ✅ **12-17 抓包实证（新发现）**
 * （`quantity:1` → 产出 1017 ×1，耗 5301 ×3）。仅「小号收尾」重播使用。
 */
export const YF_FINISH_EXCHANGE_C_ACTIVITY_ID = 2612113;
export const YF_FINISH_EXCHANGE_C_GOODS_ID = 261211303;
export const YF_FINISH_EXCHANGE_C_COST = 3;

/**
 * 本期实证战令任务 151（12-17 抓包：`{actId:2612111, missionId:261211151}` → 5298 ×800）。
 * 仅「小号收尾」重播使用；收尾按钮走状态驱动不需要它。
 */
export const YF_FINISH_MISSION_ID_151 = 261211151;

/** 抽奖十连 / 保险丝 */
export const YF_FINISH_LOTTERY_TEN = 10;
export const YF_FINISH_MAX_DRAW_REQUESTS = 100;
const ACTION_DELAY_MS = 350;

/** 累计奖扫描序列：本期从 135 起连续递增（实证 135~138） */
export function listFinishCumulativeIds(
  start = YF_FINISH_CUMULATIVE_START_ID,
  max = YF_FINISH_CUMULATIVE_MAX_ID,
) {
  const ids = [];
  for (let id = start; id <= max; id += 1) ids.push(id);
  return ids;
}

/** 兑换份数：材料余额 / 每份成本，带保险丝上限；材料不足返回 0 */
export function resolveFinishExchangeQty(material, cost, max) {
  const value = Number(material);
  if (!Number.isFinite(value) || value < cost) return 0;
  return Math.min(max, Math.floor(value / cost));
}

export function createTasksYoufengFinish(deps) {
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
    const injected = Number(deps.youfengFinishDelayMs);
    return Number.isFinite(injected) && injected >= 0
      ? injected
      : ACTION_DELAY_MS;
  };

  /** 带「刷新 Token + 重建 WSS 后重发」的发送 */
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

  /** 统一错误归类；返回 true = 触发限流需立即停本账号 */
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
      log(tokenName, `${label}当前不可领（未达标或已领完），跳过`);
    } else {
      log(tokenName, `${label}失败：${errorText(error)}`, "error");
      ctx.hardFailed = true;
    }
    return false;
  };

  /** 响应里的 role.items 是绝对快照，随时纠正本地余额 */
  const updateBalances = (ctx, response) => {
    const ticket = readItemQuantity(response, YF_FINISH_TICKET_ITEM_ID);
    if (ticket !== null) ctx.ticket = ticket;
    const a = readItemQuantity(response, YF_FINISH_EXCHANGE_A_ITEM_ID);
    if (a !== null) ctx.materialA = a;
    const b = readItemQuantity(response, YF_FINISH_EXCHANGE_B_ITEM_ID);
    if (b !== null) ctx.materialB = b;
  };

  /** 起始余额：role_getroleinfo 读一次（读不到按 0，后续响应会纠正） */
  const readBalances = async (tokenId, tokenName) => {
    const result = {
      ticket: 0,
      materialA: 0,
      materialB: 0,
    };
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
      for (const key of ["ticket", "materialA", "materialB"]) {
        const itemId =
          key === "ticket"
            ? YF_FINISH_TICKET_ITEM_ID
            : key === "materialA"
              ? YF_FINISH_EXCHANGE_A_ITEM_ID
              : YF_FINISH_EXCHANGE_B_ITEM_ID;
        const quantity = readItemQuantity(response, itemId);
        result[key] = quantity === null ? 0 : quantity;
      }
    } catch (error) {
      log(tokenName, `读取余额失败：${errorText(error)}，按 0 起步`, "warning");
    }
    return result;
  };

  /**
   * 累计抽奖奖：从实证 72 起连续试，连续 3 档不可领即停；
   * 已领 id 跨轮累积，避免重复发帧。
   */
  const claimCumulative = async (ctx, tokenId, tokenName) => {
    let count = 0;
    let consecutiveFails = 0;
    let gainedTickets = 0;

    for (const id of listFinishCumulativeIds()) {
      if (shouldStop.value || ctx.rateLimited) break;
      if (ctx.claimedCumulativeIds.has(id)) continue;

      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_claimlotterycumulative",
          { id },
          `机巧化龙累计奖 第${id}档`,
        );
        ctx.claimedCumulativeIds.add(id);
        consecutiveFails = 0;
        count += 1;
        ctx.stats.cumulatives += 1;
        const before = ctx.ticket;
        updateBalances(ctx, response);
        gainedTickets += Math.max(0, ctx.ticket - before);
        log(
          tokenName,
          `累计奖 第${id}档成功（${rewardText(response)}，余券 ${ctx.ticket}）`,
          "success",
        );
      } catch (error) {
        const kind = classifyClaimError(error);
        if (kind === "ratelimit") {
          handleError(ctx, tokenName, error, `累计奖 第${id}档`);
          break;
        }
        if (kind === "benign") {
          ctx.claimedCumulativeIds.add(id);
          await sleep(actionDelay());
          continue;
        }
        consecutiveFails += 1;
        if (consecutiveFails >= YF_FINISH_CUMULATIVE_STOP_FAILS) {
          log(tokenName, `累计奖扫档到此为止（连续 ${consecutiveFails} 档不可领）`);
          break;
        }
      }
      await sleep(actionDelay());
    }
    return { count, tickets: gainedTickets };
  };

  /** 抽奖抽干：十连优先，尾数逐张单抽；券余额以响应快照为准 */
  const runLottery = async (ctx, tokenId, tokenName) => {
    let draws = 0;
    for (
      let i = 0;
      i < YF_FINISH_MAX_DRAW_REQUESTS &&
      !shouldStop.value &&
      !ctx.rateLimited &&
      ctx.ticket > 0;
      i += 1
    ) {
      const times = ctx.ticket >= YF_FINISH_LOTTERY_TEN ? YF_FINISH_LOTTERY_TEN : 1;
      try {
        const response = await send(
          tokenId,
          tokenName,
          "activity_lottery",
          { times },
          "机巧化龙收尾抽奖",
          10000,
        );
        draws += times;
        ctx.stats.draws += times;
        const fromResponse = readItemQuantity(response, YF_FINISH_TICKET_ITEM_ID);
        ctx.ticket =
          fromResponse !== null
            ? fromResponse
            : Math.max(0, ctx.ticket - times);
        log(
          tokenName,
          `抽奖 ×${times}：${rewardText(response)}（余券 ${ctx.ticket}）`,
          "success",
        );
      } catch (error) {
        if (classifyClaimError(error) === "ratelimit") {
          handleError(ctx, tokenName, error, "抽奖");
          break;
        }
        log(tokenName, `抽奖 ×${times} 停止：${errorText(error)}`, "warning");
        break;
      }
      await sleep(actionDelay());
    }
    return draws;
  };

  /**
   * 战令：查询 → 按「complete>=1 且未领取」领取达标任务 → 等级奖 1 帧。
   * 上期是单条 261113151；本期（机巧化龙）抓包实证领了 101~105/142/143 共 7 条，
   * 全部满足「complete>=1 且未领」⇒ 改为状态驱动，服务端拒绝即 benign 跳过。
   */
  const claimWarOrder = async (ctx, tokenId, tokenName) => {
    let snapshot = null;
    try {
      snapshot = await send(
        tokenId,
        tokenName,
        "activity_warorderget",
        { actId: YF_FINISH_WARORDER_ACT_ID },
        "机巧化龙战令查询",
      );
    } catch (error) {
      handleError(ctx, tokenName, error, "战令查询");
    }
    await sleep(actionDelay());

    if (snapshot && !shouldStop.value && !ctx.rateLimited) {
      const info =
        snapshot?.activity?.warOrderActivityInfo?.[
          String(YF_FINISH_WARORDER_ACT_ID)
        ] || null;
      const complete = info?.complete || {};
      const claimed = info?.taskClaimed || {};
      const claimables = YF_FINISH_MISSION_IDS.filter((missionId) => {
        const key = String(missionId);
        if (claimed[key] === true) return false;
        return Number(complete[key] ?? 0) >= 1;
      });

      for (const missionId of claimables) {
        if (shouldStop.value || ctx.rateLimited) break;
        const seq = String(missionId).slice(-2);
        try {
          const response = await send(
            tokenId,
            tokenName,
            "activity_warordertaskclaim",
            { actId: YF_FINISH_WARORDER_ACT_ID, missionId },
            `机巧化龙战令任务 ${seq}`,
          );
          ctx.stats.warorderTasks += 1;
          log(
            tokenName,
            `战令任务 ${seq} 成功（${rewardText(response)}）`,
            "success",
          );
        } catch (error) {
          if (handleError(ctx, tokenName, error, `战令任务 ${seq}`)) break;
        }
        await sleep(actionDelay());
      }
    }

    if (shouldStop.value || ctx.rateLimited) return;
    try {
      const response = await send(
        tokenId,
        tokenName,
        "activity_warorderrewardclaim",
        { actId: YF_FINISH_WARORDER_ACT_ID },
        "机巧化龙战令等级奖",
      );
      ctx.stats.warorderLevels += 1;
      updateBalances(ctx, response);
      log(tokenName, `战令等级奖成功（${rewardText(response)}）`, "success");
    } catch (error) {
      handleError(ctx, tokenName, error, "战令等级奖");
    }
  };

  /** 兑换：按材料余额算份数，A=5296→1023，B=5297→15001 */
  const runExchange = async (ctx, tokenId, tokenName, which) => {
    const isA = which === "A";
    const goodsId = isA
      ? YF_FINISH_EXCHANGE_A_GOODS_ID
      : YF_FINISH_EXCHANGE_B_GOODS_ID;
    const cost = isA ? YF_FINISH_EXCHANGE_A_COST : YF_FINISH_EXCHANGE_B_COST;
    const max = isA
      ? YF_FINISH_EXCHANGE_A_MAX_QTY
      : YF_FINISH_EXCHANGE_B_MAX_QTY;
    const material = isA ? ctx.materialA : ctx.materialB;
    const quantity = resolveFinishExchangeQty(material, cost, max);
    if (quantity <= 0) {
      log(tokenName, `兑换${which}：材料不足（${material} < ${cost}），跳过`);
      return 0;
    }

    try {
      const response = await send(
        tokenId,
        tokenName,
        "activity_exchange",
        {
          activityId: isA
            ? YF_FINISH_EXCHANGE_A_ACTIVITY_ID
            : YF_FINISH_EXCHANGE_B_ACTIVITY_ID,
          goodsId,
          quantity,
        },
        `机巧化龙兑换${which}`,
      );
      updateBalances(ctx, response);
      ctx.stats.exchanges += 1;
      log(
        tokenName,
        `兑换${which} ×${quantity} 成功（${rewardText(response)}）`,
        "success",
      );
      return quantity;
    } catch (error) {
      handleError(ctx, tokenName, error, `兑换${which}`);
      return 0;
    }
  };

  /** 单账号：按抓包顺序跑完确定性收尾（不含打关卡） */
  const runForToken = async ({ tokenId, token }) => {
    const tokenName = token?.name || tokenId;
    const balances = await readBalances(tokenId, tokenName);
    const ctx = {
      ...balances,
      rateLimited: false,
      hardFailed: false,
      claimedCumulativeIds: new Set(),
      stats: {
        cumulatives: 0,
        draws: 0,
        warorderTasks: 0,
        warorderLevels: 0,
        exchanges: 0,
      },
    };

    log(
      tokenName,
      `收尾起始余额：券 ${ctx.ticket} / 兑换A材料 ${ctx.materialA} / 兑换B材料 ${ctx.materialB}`,
    );

    // ① 首轮累计奖（实证 72~82）
    await claimCumulative(ctx, tokenId, tokenName);
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ② 抽奖抽干
    await runLottery(ctx, tokenId, tokenName);
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ③ 抽奖后再扫累计奖（实证 id 82 是抽奖后解锁的）
    await claimCumulative(ctx, tokenId, tokenName);
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ④ 战令严格重播（只领 151 + 等级奖 1 帧）
    await claimWarOrder(ctx, tokenId, tokenName);
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ⑥ 兑换 A：5296 → 1023
    await runExchange(ctx, tokenId, tokenName, "A");
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ⑦ 兑换后抽奖（抓包这里又抽了 3 次）
    await runLottery(ctx, tokenId, tokenName);
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // ⑧ 兑换 B：5297 → 15001
    await runExchange(ctx, tokenId, tokenName, "B");
    if (shouldStop.value || ctx.rateLimited) return ctx;
    await sleep(actionDelay());

    // 兜底：兑换产券/解锁新档后再扫一轮（重跑幂等）
    await claimCumulative(ctx, tokenId, tokenName);
    await runLottery(ctx, tokenId, tokenName);

    const s = ctx.stats;
    log(
      tokenName,
      `机巧化龙收尾完成：累计奖 ${s.cumulatives} 档 / 抽奖 ${s.draws} 次 / ` +
        `战令任务 ${s.warorderTasks} + 等级奖 ${s.warorderLevels} / ` +
        `兑换 ${s.exchanges} 次，余券 ${ctx.ticket}（打关卡请手动）`,
      "success",
    );
    return ctx;
  };

  /** 批量：对所有选中账号并发跑「机巧化龙·收尾」 */
  const batchYoufengFinish = async () => {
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
          message: `=== 开始「机巧化龙·收尾」: ${tokenName} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);
        const ctx = await runForToken({ tokenId, token });
        tokenStatus.value[tokenId] = ctx.hardFailed ? "failed" : "completed";
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        log(tokenName, `机巧化龙收尾失败：${errorText(error)}`, "error");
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
    message.success("机巧化龙收尾结束（打关卡请手动）");
  };

  /**
   * 「小号收尾」：**严格重播** 12-17 抓包（master 手动收尾序列），每个号发一样的帧。
   *
   * 实证序列（local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-17…jsonl，
   * SEND 逐字节复现验证通过）：
   *   ① warorderget → ② taskclaim{missionId:261211151}（5298×800）
   *   → ③ warorderrewardclaim（券 5299×1 + 金币 10002×200）
   *   → ④ lottery{times:1} → ⑤ 兑换A{2612116,261211606,1}（1023×10）
   *   → ⑥ 兑换B{2612113,261211302,1}（15001×5000）→ ⑦ 兑换C{2612113,261211303,1}（1017×1）
   *
   * 已领 / 材料不足 / 未达标服务端 benign 拒绝跳过，无损失；限流立即停本账号。
   * 🔴 固定 quantity:1 / times:1 —— master 口径「每个号都一样」，不按余额放大。
   */
  const runXiaohaoReplay = async (ctx, tokenId, tokenName) => {
    const steps = [
      {
        cmd: "activity_warorderget",
        body: { actId: YF_FINISH_WARORDER_ACT_ID },
        label: "战令查询",
      },
      {
        cmd: "activity_warordertaskclaim",
        body: {
          actId: YF_FINISH_WARORDER_ACT_ID,
          missionId: YF_FINISH_MISSION_ID_151,
        },
        label: "战令任务151(5298×800)",
      },
      {
        cmd: "activity_warorderrewardclaim",
        body: { actId: YF_FINISH_WARORDER_ACT_ID },
        label: "战令等级奖",
      },
      {
        cmd: "activity_lottery",
        body: { times: 1 },
        label: "抽奖×1",
      },
      {
        cmd: "activity_exchange",
        body: {
          activityId: YF_FINISH_EXCHANGE_A_ACTIVITY_ID,
          goodsId: YF_FINISH_EXCHANGE_A_GOODS_ID,
          quantity: 1,
        },
        label: "兑换A(1023×10)",
      },
      {
        cmd: "activity_exchange",
        body: {
          activityId: YF_FINISH_EXCHANGE_B_ACTIVITY_ID,
          goodsId: YF_FINISH_EXCHANGE_B_GOODS_ID,
          quantity: 1,
        },
        label: "兑换B(15001×5000)",
      },
      {
        cmd: "activity_exchange",
        body: {
          activityId: YF_FINISH_EXCHANGE_C_ACTIVITY_ID,
          goodsId: YF_FINISH_EXCHANGE_C_GOODS_ID,
          quantity: 1,
        },
        label: "兑换C(1017×1)",
      },
    ];

    for (const step of steps) {
      if (shouldStop.value || ctx.rateLimited) break;
      try {
        const response = await send(
          tokenId,
          tokenName,
          step.cmd,
          step.body,
          `小号收尾·${step.label}`,
        );
        updateBalances(ctx, response);
        ctx.stats.replay += 1;
        log(tokenName, `${step.label} 成功（${rewardText(response)}）`, "success");
      } catch (error) {
        if (handleError(ctx, tokenName, error, step.label)) break;
      }
      await sleep(actionDelay());
    }
    return ctx.stats.replay;
  };

  /** 单账号「小号收尾」：只跑固定重播序列 */
  const runXiaohaoReplayForToken = async ({ tokenId, token }) => {
    const tokenName = token?.name || tokenId;
    const balances = await readBalances(tokenId, tokenName);
    const ctx = {
      ...balances,
      rateLimited: false,
      hardFailed: false,
      claimedCumulativeIds: new Set(),
      stats: {
        cumulatives: 0,
        draws: 0,
        warorderTasks: 0,
        warorderLevels: 0,
        exchanges: 0,
        replay: 0,
      },
    };

    log(
      tokenName,
      `小号收尾起始：券 ${ctx.ticket} / A材料 ${ctx.materialA} / B材料 ${ctx.materialB}，开始重播 12-17 固定序列`,
    );
    await runXiaohaoReplay(ctx, tokenId, tokenName);
    log(
      tokenName,
      `小号收尾完成：${ctx.stats.replay}/7 步成功（被拒/材料不足均正常跳过），余券 ${ctx.ticket}`,
      "success",
    );
    return ctx;
  };

  /** 批量：对所有选中账号并发跑「小号收尾」固定重播 */
  const batchYoufengXiaohaoFinish = async () => {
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
          message: `=== 开始「机巧化龙·小号收尾」: ${tokenName} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);
        const ctx = await runXiaohaoReplayForToken({ tokenId, token });
        tokenStatus.value[tokenId] = ctx.hardFailed ? "failed" : "completed";
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        log(tokenName, `小号收尾失败：${errorText(error)}`, "error");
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
    message.success("机巧化龙小号收尾结束");
  };

  return { batchYoufengFinish, batchYoufengXiaohaoFinish };
}

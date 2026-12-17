/**
 * 机巧化龙（临时活动·收尾）回归测试 —— 2026-12-12 换皮轮换
 *
 * 证据：`local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-12T10-36-05-343Z.jsonl`
 *   （157 帧 / SEND 61，SEND 58/58 逐字节精确、0 失败）
 *   实证：战令 2612111（任务领 101~105/142/143，均 complete>=1 且未领）；
 *   累计奖 135~138；券 5299 / A材料 5300 / B材料 5301；
 *   兑换B activityId 2612113 实证（runtime 埋点 LaborFestivalId），
 *   兑换A 2612116 / 两笔 goodsId 261211606 / 261211302 为同构推测（benign 兜底）。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  YF_FINISH_WARORDER_ACT_ID,
  YF_FINISH_MISSION_IDS,
  YF_FINISH_CUMULATIVE_START_ID,
  YF_FINISH_EXCHANGE_A_ACTIVITY_ID,
  YF_FINISH_EXCHANGE_A_GOODS_ID,
  YF_FINISH_EXCHANGE_A_COST,
  YF_FINISH_EXCHANGE_B_ACTIVITY_ID,
  YF_FINISH_EXCHANGE_B_GOODS_ID,
  YF_FINISH_EXCHANGE_B_COST,
  listFinishCumulativeIds,
  resolveFinishExchangeQty,
  createTasksYoufengFinish,
} from "../src/utils/batch/tasksYoufengFinish.js";

test("收尾：活动 ID / 兑换 ID 与抓包一致（本期机巧化龙）", () => {
  assert.equal(YF_FINISH_WARORDER_ACT_ID, 2612111);
  assert.equal(YF_FINISH_CUMULATIVE_START_ID, 135); // 本期实证起点
  assert.equal(YF_FINISH_EXCHANGE_B_ACTIVITY_ID, 2612113); // LaborFestivalId 实证
  assert.equal(YF_FINISH_EXCHANGE_A_ACTIVITY_ID, 2612116); // 同构推测 +980
  assert.equal(YF_FINISH_EXCHANGE_A_GOODS_ID, 261211606); // 同构推测 +98000
  assert.equal(YF_FINISH_EXCHANGE_B_GOODS_ID, 261211302); // 同构推测 +98000
  // 上期实证的任务 143 在本期全集里（状态驱动领取）
  assert.ok(YF_FINISH_MISSION_IDS.includes(261211143));
});

test("累计奖扫描：从 135 起连续递增（实证 135~138）", () => {
  const ids = listFinishCumulativeIds(135, 138);
  assert.deepEqual(ids, [135, 136, 137, 138]);
  assert.ok(listFinishCumulativeIds(135, 200).every((id) => id >= 1));
});

test("兑换份数：按材料 / 每份成本算，带保险丝上限，不足返回 0", () => {
  assert.equal(resolveFinishExchangeQty(2, 1, 20), 2); // A: 5300×2 → 2 份
  assert.equal(resolveFinishExchangeQty(45, 5, 20), 9); // B: 5301×45 → 9 份
  assert.equal(resolveFinishExchangeQty(4, 5, 20), 0); // 不足一份，不发
  assert.equal(resolveFinishExchangeQty(100, 1, 20), 20); // 保险丝封顶
  assert.equal(resolveFinishExchangeQty(undefined, 1, 20), 0);
});

test("收尾一键：累计奖→抽奖→战令状态驱动→兑换A→兑换B，命令与参数逐条核对", async () => {
  const commands = [];
  const logs = [];
  let cumCalls = 0;
  let lotteryCalls = 0;
  let ticket = 0;

  const notClaimable = () =>
    Object.assign(new Error("未达成"), { code: 200020 });

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command, body) {
      commands.push({ command, body });
      switch (command) {
        case "role_getroleinfo":
          return {
            role: {
              items: {
                "5299": { quantity: ticket },
                "5300": { quantity: 2 },
                "5301": { quantity: 45 },
              },
            },
          };
        case "activity_claimlotterycumulative": {
          cumCalls += 1;
          // 前 2 档可领，之后连续失败 → 触顶停机
          if (cumCalls > 2) throw notClaimable();
          ticket += 1;
          return {
            reward: [{ type: 3, itemId: 5299, value: 1 }],
            role: { items: { "5299": { quantity: ticket } } },
          };
        }
        case "activity_lottery": {
          lotteryCalls += 1;
          ticket = Math.max(0, ticket - (body.times || 1));
          return {
            reward: [{ type: 3, itemId: 1016, value: 66 }],
            role: { items: { "5299": { quantity: ticket } } },
          };
        }
        case "activity_warorderget":
          return {
            activity: {
              warOrderActivityInfo: {
                "2612111": {
                  complete: { "261211101": 15, "261211102": 3 },
                  taskClaimed: { "261211101": true },
                  rewardClaimed: {},
                },
              },
            },
          };
        case "activity_warordertaskclaim":
          return { reward: [{ type: 3, itemId: 5298, value: 500 }] };
        case "activity_warorderrewardclaim":
          return {
            reward: [{ type: 3, itemId: 5299, value: 1 }],
            role: { items: { "5299": { quantity: ticket } } },
          };
        case "activity_exchange":
          return {
            reward: [
              {
                type: 3,
                itemId: body.goodsId === 261211606 ? 1023 : 15001,
                value: 10,
              },
            ],
            role: { items: { "5299": { quantity: ticket } } },
          };
        default:
          return {};
      }
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksYoufengFinish({
    selectedTokens: { value: ["t1"] },
    tokens: { value: [{ id: "t1", name: "测试角色" }] },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    reconnectWithFreshToken: async () => {},
    youfengFinishDelayMs: 0,
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { warning() {}, success() {} },
    currentRunningTokenId: { value: null },
  });

  await tasks.batchYoufengFinish();

  assert.ok(commands.find((c) => c.command === "role_getroleinfo"));

  const cumulatives = commands.filter(
    (c) => c.command === "activity_claimlotterycumulative",
  );
  assert.ok(cumulatives.length >= 2);
  assert.equal(cumulatives[0].body.id, 135, "累计奖从本期实证的 135 起");
  assert.ok(
    cumulatives.every((c) => c.body.id >= 135),
    "不得扫到 135 之前的无效档",
  );

  assert.ok(lotteryCalls >= 1, "应抽奖");
  assert.ok(
    commands.some((c) => c.command === "activity_lottery" && c.body.times === 1),
    "尾数逐张单抽",
  );

  // 战令：状态驱动 —— 102 达标未领 → 应领；101 已领 → 不应重发
  const taskClaims = commands.filter(
    (c) => c.command === "activity_warordertaskclaim",
  );
  assert.ok(
    taskClaims.some((c) => c.body.missionId === 261211102),
    "应领达标未领的任务",
  );
  assert.ok(
    !taskClaims.some((c) => c.body.missionId === 261211101),
    "已领的 101 不应重发",
  );
  assert.deepEqual(
    commands.find((c) => c.command === "activity_warorderget").body,
    { actId: 2612111 },
  );
  assert.deepEqual(
    commands.find((c) => c.command === "activity_warorderrewardclaim").body,
    { actId: 2612111 },
  );

  const exchanges = commands.filter((c) => c.command === "activity_exchange");
  assert.equal(exchanges.length, 2, "兑换 A + B 各一次");
  assert.deepEqual(exchanges[0].body, {
    activityId: 2612116,
    goodsId: 261211606,
    quantity: 2,
  });
  assert.deepEqual(exchanges[1].body, {
    activityId: 2612113,
    goodsId: 261211302,
    quantity: 9,
  });

  // 打关卡不在本按钮内
  assert.ok(
    !commands.some(
      (c) => c.command === "fight_startlevel" || c.command === "fight_endlevel",
    ),
    "打关卡需手动，不应自动化",
  );
  assert.ok(logs.some((l) => String(l.message).includes("机巧化龙收尾完成")));
});

test("小号收尾：严格重播 12-17 固定 7 帧，参数逐条核对", async () => {
  const commands = [];
  const logs = [];

  const notClaimable = () =>
    Object.assign(new Error("未达成"), { code: 200020 });

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command, body) {
      commands.push({ command, body });
      // 战令任务 151 / 兑换成功；其余按命令给空响应
      if (command === "activity_warordertaskclaim") {
        if (body.missionId === 261211151) {
          return { reward: [{ type: 3, itemId: 5298, value: 800 }] };
        }
        throw notClaimable();
      }
      if (command === "activity_exchange") {
        const gain = { 261211606: 1023, 261211302: 15001, 261211303: 1017 };
        return {
          reward: [{ type: 3, itemId: gain[body.goodsId], value: 10 }],
        };
      }
      if (command === "activity_warorderrewardclaim") {
        return { reward: [{ type: 3, itemId: 5299, value: 1 }] };
      }
      return {};
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksYoufengFinish({
    selectedTokens: { value: ["t1"] },
    tokens: { value: [{ id: "t1", name: "小号" }] },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    reconnectWithFreshToken: async () => {},
    youfengFinishDelayMs: 0,
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { warning() {}, success() {} },
    currentRunningTokenId: { value: null },
  });

  await tasks.batchYoufengXiaohaoFinish();

  // 严格重播：7 个业务帧，顺序与参数与 12-17 抓包逐条一致
  const seq = commands
    .filter((c) => c.command !== "role_getroleinfo")
    .map((c) => [c.command, JSON.stringify(c.body)]);
  assert.deepEqual(seq, [
    ["activity_warorderget", '{"actId":2612111}'],
    ["activity_warordertaskclaim", '{"actId":2612111,"missionId":261211151}'],
    ["activity_warorderrewardclaim", '{"actId":2612111}'],
    ["activity_lottery", '{"times":1}'],
    ["activity_exchange", '{"activityId":2612116,"goodsId":261211606,"quantity":1}'],
    ["activity_exchange", '{"activityId":2612113,"goodsId":261211302,"quantity":1}'],
    ["activity_exchange", '{"activityId":2612113,"goodsId":261211303,"quantity":1}'],
  ]);
  // 12-17 抓包里没有的命令不得出现
  assert.ok(
    !commands.some(
      (c) =>
        c.command === "activity_claimlotterycumulative" ||
        c.command === "activity_commonbuygoods" ||
        c.command === "activity_claimsignreward" ||
        c.command === "fight_startlevel" ||
        c.command === "fight_endlevel",
    ),
    "小号收尾只重播固定 7 帧",
  );
  assert.ok(logs.some((l) => String(l.message).includes("小号收尾完成")));
});

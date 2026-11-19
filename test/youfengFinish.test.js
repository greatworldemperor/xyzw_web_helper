/**
 * 有凤来仪·收尾（临时活动）回归测试
 *
 * 证据：`local-data/youfenglaiyi/xyzw-runtime-wss-2026-11-19T15-29-30-052Z.jsonl`
 *       （107 帧 / SEND 47，SEND 39/39 逐字节精确、0 失败）
 * 请求实证：
 *   activity_claimlotterycumulative {id:72..82}
 *   activity_lottery {times:10} / {times:1}
 *   activity_warordertaskclaim {actId:2611131, missionId:261113151}
 *   activity_exchange {activityId:2611136, goodsId:261113606, quantity:2}
 *   activity_exchange {activityId:2611133,  goodsId:261113302, quantity:9}
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  YF_FINISH_WARORDER_ACT_ID,
  YF_FINISH_MISSION_ID,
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

test("收尾：活动 ID / 兑换 ID 与抓包一致", () => {
  assert.equal(YF_FINISH_WARORDER_ACT_ID, 2611131);
  assert.equal(YF_FINISH_MISSION_ID, 261113151); // 只领序号 51
  assert.equal(YF_FINISH_CUMULATIVE_START_ID, 72); // 起点 72，不是 68
  assert.equal(YF_FINISH_EXCHANGE_A_ACTIVITY_ID, 2611136);
  assert.equal(YF_FINISH_EXCHANGE_A_GOODS_ID, 261113606);
  assert.equal(YF_FINISH_EXCHANGE_B_ACTIVITY_ID, 2611133);
  assert.equal(YF_FINISH_EXCHANGE_B_GOODS_ID, 261113302);
});

test("累计奖扫描：从 72 起连续递增（实证 72~82），不到 1 也不产生非法 id", () => {
  const ids = listFinishCumulativeIds(72, 82);
  assert.equal(ids.length, 11);
  assert.deepEqual(ids, [72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82]);
  assert.ok(listFinishCumulativeIds(72, 100).every((id) => id >= 1));
});

test("兑换份数：按材料 / 每份成本算，带保险丝上限，不足返回 0", () => {
  assert.equal(resolveFinishExchangeQty(2, 1, 20), 2); // A: 5296×2 → 2 份（实证）
  assert.equal(resolveFinishExchangeQty(45, 5, 20), 9); // B: 5297×45 → 9 份（实证）
  assert.equal(resolveFinishExchangeQty(4, 5, 20), 0); // 不足一份，不发
  assert.equal(resolveFinishExchangeQty(100, 1, 20), 20); // 保险丝封顶
  assert.equal(resolveFinishExchangeQty(undefined, 1, 20), 0);
});

test("收尾一键：累计奖→抽奖→战令151→兑换A→兑换B，命令与参数逐条核对", async () => {
  const commands = [];
  const logs = [];
  let cumCalls = 0;
  let lotteryCalls = 0;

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
                "5295": { quantity: 1 },
                "5296": { quantity: 2 },
                "5297": { quantity: 45 },
              },
            },
          };
        case "activity_claimlotterycumulative": {
          cumCalls += 1;
          // 前 2 档可领，之后连续失败 → 触顶停机
          if (cumCalls > 2) throw notClaimable();
          return {
            reward: [{ type: 3, itemId: 5295, value: 1 }],
            role: { items: { "5295": { quantity: 1 + cumCalls } } },
          };
        }
        case "activity_lottery": {
          lotteryCalls += 1;
          return {
            reward: [{ type: 3, itemId: 1016, value: 66 }],
            role: { items: { "5295": { quantity: 0 } } },
          };
        }
        case "activity_warorderget":
          return { activity: { warOrderActivityInfo: { "2611131": {} } } };
        case "activity_warordertaskclaim":
          return { reward: [{ type: 3, itemId: 5294, value: 800 }] };
        case "activity_warorderrewardclaim":
          return {
            reward: [{ type: 3, itemId: 5295, value: 1 }],
            role: { items: { "5295": { quantity: 1 } } },
          };
        case "activity_exchange":
          return {
            reward: [{ type: 3, itemId: body.goodsId === 261113606 ? 1023 : 15001, value: 10 }],
            role: { items: { "5295": { quantity: 0 } } },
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

  const find = (cmd) => commands.find((c) => c.command === cmd);
  assert.ok(find("role_getroleinfo"));

  const cumulatives = commands.filter(
    (c) => c.command === "activity_claimlotterycumulative",
  );
  assert.ok(cumulatives.length >= 2);
  assert.equal(cumulatives[0].body.id, 72, "累计奖从实证的 72 起");
  assert.ok(
    cumulatives.every((c) => c.body.id >= 72),
    "不得扫到 68 之前的无效档",
  );

  assert.ok(lotteryCalls >= 1, "应抽奖");
  assert.ok(
    commands.some((c) => c.command === "activity_lottery" && c.body.times === 1),
    "尾数逐张单抽",
  );

  const taskClaim = find("activity_warordertaskclaim");
  assert.deepEqual(taskClaim.body, {
    actId: 2611131,
    missionId: 261113151,
  });
  assert.deepEqual(find("activity_warorderrewardclaim").body, {
    actId: 2611131,
  });

  const exchanges = commands.filter((c) => c.command === "activity_exchange");
  assert.equal(exchanges.length, 2, "兑换 A + B 各一次");
  assert.deepEqual(exchanges[0].body, {
    activityId: 2611136,
    goodsId: 261113606,
    quantity: 2,
  });
  assert.deepEqual(exchanges[1].body, {
    activityId: 2611133,
    goodsId: 261113302,
    quantity: 9,
  });

  // 打关卡不在本按钮内
  assert.ok(
    !commands.some(
      (c) => c.command === "fight_startlevel" || c.command === "fight_endlevel",
    ),
    "打关卡需手动，不应自动化",
  );
  assert.ok(logs.some((l) => String(l.message).includes("有凤来仪收尾完成")));
});

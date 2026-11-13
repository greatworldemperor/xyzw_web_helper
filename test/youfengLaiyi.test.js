/**
 * 有凤来仪（临时活动）协议常量 / 纯函数 / 多轮闭环回归测试
 *
 * 证据：`local-data/youfenglaiyi/youfenglaiyi.jsonl`（2026-11-13，9736服）
 *   skill `xyzw-protocol-re` 全量解码，SEND **38/38 逐字节精确、0 失败**。
 *   请求体实证：
 *     activity_claimsignreward   {activityId:2611135, patchDay:0}
 *     activity_commonbuygoods    {goodsId:26111341}
 *     activity_warorderget       {actId:2611131}
 *     activity_warordertaskclaim {actId:2611131, missionId:261113101/102/103/104/105/142}
 *     activity_warorderrewardclaim {actId:2611131}
 *     activity_lottery           {times:1} / {times:10}
 *     activity_claimlotterycumulative {id:68}
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  YF_SIGN_ACTIVITY_ID,
  YF_GIFT_GOODS_ID,
  YF_WARORDER_ACT_ID,
  YF_TICKET_ITEM_ID,
  YF_POINT_ITEM_ID,
  YF_ALL_MISSION_IDS,
  YF_CUMULATIVE_CENTER_ID,
  listCumulativeScanIds,
  listClaimableMissions,
  pickWarOrderInfo,
  createTasksYoufengLaiyi,
} from "../src/utils/batch/tasksYoufengLaiyi.js";

test("有凤来仪：活动 ID / 道具 ID 与抓包请求逐条一致", () => {
  assert.equal(YF_SIGN_ACTIVITY_ID, 2611135);
  assert.equal(YF_GIFT_GOODS_ID, 26111341);
  assert.equal(YF_WARORDER_ACT_ID, 2611131);
  assert.equal(YF_TICKET_ITEM_ID, 5295);
  assert.equal(YF_POINT_ITEM_ID, 5294);
  assert.equal(YF_CUMULATIVE_CENTER_ID, 68);
});

test("有凤来仪：战令 missionId = actId×100 + 序号（每日 01~05 / 周 41~59）", () => {
  assert.equal(YF_ALL_MISSION_IDS.length, 24);
  assert.deepEqual(YF_ALL_MISSION_IDS.slice(0, 5), [
    261113101, 261113102, 261113103, 261113104, 261113105,
  ]);
  assert.equal(YF_ALL_MISSION_IDS[5], 261113141);
  assert.equal(YF_ALL_MISSION_IDS[23], 261113159);
  // 抓包里实际出现过的 6 条 taskclaim 请求
  for (const id of [
    261113101,
    261113102,
    261113103,
    261113104,
    261113105,
    261113142,
  ]) {
    assert.ok(YF_ALL_MISSION_IDS.includes(id), `缺少抓包实证的 ${id}`);
  }
});

test("累计档宽扫：以 68 起、双向扩散、无重复、全部 >=1", () => {
  const ids = listCumulativeScanIds(68, 5);
  assert.deepEqual(ids, [68, 67, 69, 66, 70, 65, 71, 64, 72, 63, 73]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id >= 1));
  // 中心比半径小也不产生 0 / 负数 id
  assert.ok(listCumulativeScanIds(3, 30).every((id) => id >= 1));
});

test("listClaimableMissions：只挑 complete>=1 且未领取（BON map 键是字符串）", () => {
  const info = {
    complete: { "261113101": 15, "261113102": 3, "261113103": 0 },
    taskClaimed: { "261113101": true, "261113102": false },
  };
  assert.deepEqual(listClaimableMissions(info), [261113102]);
  assert.deepEqual(listClaimableMissions(null), []);
});

test("pickWarOrderInfo：按抓包真实嵌套取快照（外层键是 actId 字符串）", () => {
  const body = {
    activity: {
      warOrderActivityInfo: {
        "2611131": {
          complete: { "261113101": 15 },
          taskClaimed: {},
          rewardClaimed: {},
        },
      },
    },
  };
  assert.equal(pickWarOrderInfo(body).complete["261113101"], 15);
  assert.equal(pickWarOrderInfo({}), null);
});

test("一键全套：签到/礼包/战令/抽奖多轮闭环，零进展即停", async () => {
  const commands = [];
  const logs = [];
  let warOrderCalls = 0;
  let levelCalls = 0;
  let lotteryCalls = 0;

  const notCompleted = () =>
    Object.assign(new Error("条件不满足"), { code: 200020 });

  // 抽奖推进 complete：第 1 轮只有 101 达标；第 2 轮 103 也达标；第 3 轮全领完
  const snapshot = () => {
    warOrderCalls += 1;
    const complete = {};
    const taskClaimed = {};
    if (warOrderCalls === 1) {
      complete["261113101"] = 15;
    } else if (warOrderCalls === 2) {
      taskClaimed["261113101"] = true;
      complete["261113103"] = 1;
    } else {
      taskClaimed["261113101"] = true;
      taskClaimed["261113103"] = true;
    }
    return {
      activity: {
        warOrderActivityInfo: {
          "2611131": { complete, taskClaimed, rewardClaimed: {} },
        },
      },
    };
  };

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command, body) {
      commands.push({ command, body });
      switch (command) {
        case "role_getroleinfo":
          return { role: { items: { "5295": { quantity: 1 } } } };
        case "activity_claimsignreward":
          return {
            reward: [{ type: 3, itemId: 5295, value: 10 }],
            role: { items: { "5295": { quantity: 1 } } },
          };
        case "activity_commonbuygoods":
          return { reward: [{ type: 3, itemId: 5295, value: 1 }] };
        case "activity_warorderget":
          return snapshot();
        case "activity_warordertaskclaim":
          return { reward: [{ type: 3, itemId: 5294, value: 500 }] };
        case "activity_warorderrewardclaim": {
          levelCalls += 1;
          if (levelCalls > 1) throw notCompleted();
          return {
            reward: [{ type: 3, itemId: 5295, value: 3 }],
            activity: {
              warOrderActivityInfo: {
                "2611131": { rewardClaimed: { "1281": 1 } },
              },
            },
          };
        }
        case "activity_claimlotterycumulative":
          throw notCompleted(); // 连续 3 档不可领即停
        case "activity_lottery": {
          lotteryCalls += 1;
          return {
            reward: [{ type: 3, itemId: 1016, value: 66 }],
            role: { items: { "5295": { quantity: 0 } } },
          };
        }
        default:
          return {};
      }
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksYoufengLaiyi({
    selectedTokens: { value: ["token-1"] },
    tokens: { value: [{ id: "token-1", name: "测试角色" }] },
    tokenStatus: { value: {} },
    isRunning: { value: false },
    shouldStop: { value: false },
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    reconnectWithFreshToken: async () => {},
    youfengActionDelayMs: 0,
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { warning() {}, success() {} },
    currentRunningTokenId: { value: null },
  });

  await tasks.batchYoufengAll();

  const find = (command) => commands.find((c) => c.command === command);
  assert.equal(find("activity_claimsignreward").body.activityId, 2611135);
  assert.equal(find("activity_claimsignreward").body.patchDay, 0);
  assert.equal(find("activity_commonbuygoods").body.goodsId, 26111341);
  assert.equal(find("activity_warorderget").body.actId, 2611131);

  const taskClaims = commands.filter(
    (c) => c.command === "activity_warordertaskclaim",
  );
  assert.ok(
    taskClaims.some((c) => c.body.missionId === 261113101),
    "第 1 轮应领 101",
  );
  assert.ok(
    taskClaims.some((c) => c.body.missionId === 261113103),
    "第 2 轮应领抽奖推进后新达标的 103",
  );
  assert.ok(find("activity_warorderrewardclaim"), "应领战令等级奖励");
  assert.ok(
    commands.some(
      (c) => c.command === "activity_claimlotterycumulative" && c.body.id === 68,
    ),
    "累计奖应从抓包实证的第 68 档开始扫",
  );
  assert.equal(lotteryCalls, 1);
  assert.equal(find("activity_lottery").body.times, 1, "尾数逐张单抽");

  // 3 轮：第 1 轮有进展、第 2 轮抽奖推进后再领、第 3 轮零进展即停
  assert.equal(warOrderCalls, 3, "零进展应收敛，不能空转 8 轮");
  assert.ok(logs.some((l) => String(l.message).includes("有凤来仪完成")));
});

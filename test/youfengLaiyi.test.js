/**
 * 机巧化龙（临时活动·一键全套）回归测试 —— 2026-12-12 换皮轮换
 * （首期「有凤来仪」2026-11-13，协议同构、ID 更新）
 *
 * 证据：`local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-12T10-36-05-343Z.jsonl`
 *   （157 帧 / SEND 61，skill xyzw-protocol-re 解码，SEND **58/58 逐字节精确、0 失败**）
 *   关键实证：补签到 patchDay:1 = 补昨天（master 漏签场景）、patchDay:0 = 当天；
 *   战令 actId 2612111；礼包 goodsId 26121141；券 5299 / 积分 5298；累计奖 135~138。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  YF_SIGN_ACTIVITY_ID,
  YF_SIGN_PATCH_DAYS,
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

test("机巧化龙：活动 ID / 道具 ID 与抓包请求逐条一致", () => {
  assert.equal(YF_SIGN_ACTIVITY_ID, 2612115);
  assert.equal(YF_GIFT_GOODS_ID, 26121141);
  assert.equal(YF_WARORDER_ACT_ID, 2612111);
  assert.equal(YF_TICKET_ITEM_ID, 5299);
  assert.equal(YF_POINT_ITEM_ID, 5298);
  assert.equal(YF_CUMULATIVE_CENTER_ID, 135);
  assert.deepEqual([...YF_SIGN_PATCH_DAYS], [1, 0], "先补昨天(1)再当天(0)");
});

test("机巧化龙：战令 missionId = actId×100 + 序号（每日 01~05 / 周 41~59）", () => {
  assert.equal(YF_ALL_MISSION_IDS.length, 24);
  assert.deepEqual(YF_ALL_MISSION_IDS.slice(0, 5), [
    261211101, 261211102, 261211103, 261211104, 261211105,
  ]);
  assert.equal(YF_ALL_MISSION_IDS[5], 261211141);
  assert.equal(YF_ALL_MISSION_IDS[23], 261211159);
  // 抓包里实际出现过的 taskclaim 请求（101~105 / 142 / 143 均实证）
  for (const id of [
    261211101,
    261211102,
    261211103,
    261211104,
    261211105,
    261211142,
    261211143,
  ]) {
    assert.ok(YF_ALL_MISSION_IDS.includes(id), `缺少抓包实证的 ${id}`);
  }
});

test("累计档宽扫：以 135 为中心双向扩散、无重复、全部 >=1", () => {
  const ids = listCumulativeScanIds(135, 5);
  assert.deepEqual(ids, [
    135, 134, 136, 133, 137, 132, 138, 131, 139, 130, 140,
  ]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id >= 1));
  // 中心比半径小也不产生 0 / 负数 id
  assert.ok(listCumulativeScanIds(3, 30).every((id) => id >= 1));
});

test("listClaimableMissions：只挑 complete>=1 且未领取（BON map 键是字符串）", () => {
  const info = {
    complete: { "261211101": 15, "261211102": 3, "261211103": 0 },
    taskClaimed: { "261211101": true, "261211102": false },
  };
  assert.deepEqual(listClaimableMissions(info), [261211102]);
  assert.deepEqual(listClaimableMissions(null), []);
});

test("pickWarOrderInfo：按抓包真实嵌套取快照（外层键是 actId 字符串）", () => {
  const body = {
    activity: {
      warOrderActivityInfo: {
        "2612111": {
          complete: { "261211101": 15 },
          taskClaimed: {},
          rewardClaimed: {},
        },
      },
    },
  };
  assert.equal(pickWarOrderInfo(body).complete["261211101"], 15);
  assert.equal(pickWarOrderInfo({}), null);
});

test("一键全套：补签+当天→礼包→战令→抽奖多轮闭环，零进展即停", async () => {
  const commands = [];
  const logs = [];
  let warOrderCalls = 0;
  let levelCalls = 0;
  let lotteryCalls = 0;
  let ticket = 1; // 起始券

  const notCompleted = () =>
    Object.assign(new Error("条件不满足"), { code: 200020 });

  // 抽奖推进 complete：第 1 轮只有 101 达标；第 2 轮 103 也达标；第 3 轮全领完
  const snapshot = () => {
    warOrderCalls += 1;
    const complete = {};
    const taskClaimed = {};
    if (warOrderCalls === 1) {
      complete["261211101"] = 15;
    } else if (warOrderCalls === 2) {
      taskClaimed["261211101"] = true;
      complete["261211103"] = 1;
    } else {
      taskClaimed["261211101"] = true;
      taskClaimed["261211103"] = true;
    }
    return {
      activity: {
        warOrderActivityInfo: {
          "2612111": { complete, taskClaimed, rewardClaimed: {} },
        },
      },
    };
  };

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command, body) {
      commands.push({ command, body });
      switch (command) {
        case "role_getroleinfo":
          return { role: { items: { "5299": { quantity: ticket } } } };
        case "activity_claimsignreward": {
          // 实证：patchDay:1 补签给金币，patchDay:0 当天给券 ×10
          if (body.patchDay === 1) {
            return {
              reward: [{ type: 3, itemId: 1001, value: 30 }],
              role: { items: { "1001": { quantity: 8849 } } },
            };
          }
          ticket += 10;
          return {
            reward: [{ type: 3, itemId: 5299, value: 10 }],
            role: { items: { "5299": { quantity: ticket } } },
          };
        }
        case "activity_commonbuygoods": {
          ticket += 1;
          return {
            reward: [{ type: 3, itemId: 5299, value: 1 }],
            role: { items: { "5299": { quantity: ticket } } },
          };
        }
        case "activity_warorderget":
          return snapshot();
        case "activity_warordertaskclaim":
          return { reward: [{ type: 3, itemId: 5298, value: 500 }] };
        case "activity_warorderrewardclaim": {
          levelCalls += 1;
          if (levelCalls > 1) throw notCompleted();
          ticket += 3;
          return {
            reward: [{ type: 3, itemId: 5299, value: 3 }],
            activity: {
              warOrderActivityInfo: {
                "2612111": { rewardClaimed: { "1281": 1 } },
              },
            },
          };
        }
        case "activity_claimlotterycumulative":
          throw notCompleted(); // 连续 3 档不可领即停
        case "activity_lottery": {
          lotteryCalls += 1;
          ticket = Math.max(0, ticket - (body.times || 1));
          return {
            reward: [{ type: 3, itemId: 1016, value: 66 }],
            role: { items: { "5299": { quantity: ticket } } },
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

  const signClaims = commands.filter(
    (c) => c.command === "activity_claimsignreward",
  );
  assert.deepEqual(
    signClaims.map((c) => c.body.patchDay),
    [1, 0],
    "先补昨天(1)再当天(0)，两条都发",
  );
  assert.equal(signClaims[0].body.activityId, 2612115);
  assert.equal(signClaims[1].body.activityId, 2612115);
  assert.equal(
    commands.find((c) => c.command === "activity_commonbuygoods").body.goodsId,
    26121141,
  );
  assert.equal(
    commands.find((c) => c.command === "activity_warorderget").body.actId,
    2612111,
  );

  const taskClaims = commands.filter(
    (c) => c.command === "activity_warordertaskclaim",
  );
  assert.ok(
    taskClaims.some((c) => c.body.missionId === 261211101),
    "第 1 轮应领 101",
  );
  assert.ok(
    taskClaims.some((c) => c.body.missionId === 261211103),
    "第 2 轮应领抽奖推进后新达标的 103",
  );
  assert.ok(
    commands.find((c) => c.command === "activity_warorderrewardclaim"),
    "应领战令等级奖励",
  );
  assert.ok(
    commands.some(
      (c) =>
        c.command === "activity_claimlotterycumulative" && c.body.id === 135,
    ),
    "累计奖以本期实证 135 为中心扫",
  );
  assert.ok(lotteryCalls >= 1);
  assert.equal(
    commands.find((c) => c.command === "activity_lottery").body.times,
    10,
    "券 ≥10 张时首帧十连优先",
  );
  assert.ok(
    commands.some(
      (c) => c.command === "activity_lottery" && c.body.times === 1,
    ),
    "尾数逐张单抽",
  );

  // 3 轮：第 1 轮有进展、第 2 轮抽奖推进后再领、第 3 轮零进展即停
  assert.equal(warOrderCalls, 3, "零进展应收敛，不能空转 8 轮");
  assert.ok(logs.some((l) => String(l.message).includes("机巧化龙完成")));
});

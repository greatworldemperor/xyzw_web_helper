import assert from "node:assert/strict";
import { test } from "node:test";

import { createTasksTower } from "../src/utils/batch/tasksTower.js";
import { getTowerActId } from "../src/utils/towerActId.js";

test("skinChallenge surfaces command failures to the log", async () => {
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const logs = [];

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      // 2026-12-25 修复后口径：
      // - towers_start 抛错被 try/catch 兜底（打 warning 日志后改为直接战斗，不再中断任务）
      // - towers_fight 抛错冒泡到顶层 → tokenStatus=failed，错误进日志
      if (command === "towers_start") {
        throw new Error("服务器错误: 400340 - 未知错误");
      }
      if (command === "towers_fight") {
        throw new Error("服务器错误: 400340 - 未知错误");
      }

      return {
        actId: getTowerActId(),
        levelRewardMap: {},
      };
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksTower({
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { success: () => {} },
    currentRunningTokenId,
  });

  await tasks.skinChallenge();

  assert.equal(tokenStatus.value["token-1"], "failed");
  assert.equal(
    logs.some((entry) => entry.message.includes("400340")),
    true,
  );
});

test("skinChallenge resumes an in-progress tower without re-starting it", async () => {
  // 2026-12-25 实机结论（世界国皇帝@9751）：塔 fighting=true 时发 towers_start 报
  // 200330「无效的ID」，直接 towers_fight 可接续。修复后：残留挑战跳过 start 连续 fight。
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const commands = [];
  let fightCalls = 0;
  const logs = [];

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);
      if (command === "towers_getinfo") {
        const cleared = fightCalls >= 2;
        return {
          towerData: {
            actId: getTowerActId(),
            todayUseTickCnt: fightCalls,
            levelRewardMap: cleared ? { 1008: 1 } : {},
            towerData: {
              1: { towerType: 1, fighting: !cleared, actTowerLv: 5, winCnt: 4 },
            },
          },
        };
      }
      if (command === "towers_start") {
        throw new Error("服务器错误: 200330 - 无效的ID");
      }
      if (command === "towers_fight") {
        fightCalls++;
        return {
          todayUseTickCnt: fightCalls,
          battleData: { result: { accept: { ext: { curHP: 0 } } } },
        };
      }
      // 领奖循环：第 2 次抛错模拟「领完」退出
      if (command === "activity_startactegame") {
        if (commands.filter((c) => c === "activity_startactegame").length >= 2) {
          throw new Error("已领完");
        }
        return { ok: true };
      }
      return { ok: true };
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksTower({
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { success: () => {} },
    currentRunningTokenId,
  });

  await tasks.skinChallenge();

  assert.equal(tokenStatus.value["token-1"], "completed");
  // 残留挑战（fighting=true）→ 全程不得发出 towers_start
  assert.equal(commands.includes("towers_start"), false);
  assert.ok(fightCalls >= 2, "应连续 fight 至通关");
  assert.equal(
    logs.some((entry) => entry.message.includes("进行中的挑战")),
    true,
  );
});

test("skinChallenge re-opens a session and burns all daily ticks after a loss", async () => {
  // 2026-12-25 master 实机定案：输了会话关闭（fighting=false），必须重新 start 开新局，
  // 输赢都有参与奖 → 打满每日 10 次才停。直接再 fight 会报 7900019。
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const commands = [];
  const logs = [];
  let startCalls = 0;
  let fightCalls = 0;

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);
      if (command === "towers_getinfo") {
        return {
          towerData: {
            actId: getTowerActId(),
            todayUseTickCnt: startCalls,
            levelRewardMap: null,
            towerData: {
              1: { towerType: 1, fighting: false, actTowerLv: 8, winCnt: 0, maxWinCnt: 7 },
            },
          },
        };
      }
      if (command === "towers_start") {
        startCalls++;
        return { towerData: { todayUseTickCnt: startCalls } };
      }
      if (command === "towers_fight") {
        fightCalls++;
        // 永远打不过（curHP>0）
        return {
          todayUseTickCnt: startCalls,
          battleData: { result: { accept: { ext: { curHP: 12345 } } } },
        };
      }
      // 领奖循环：第 2 次抛错模拟「领完」退出
      if (command === "activity_startactegame") {
        if (commands.filter((c) => c === "activity_startactegame").length >= 2) {
          throw new Error("已领完");
        }
        return { ok: true };
      }
      return { ok: true };
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksTower({
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { success: () => {} },
    currentRunningTokenId,
  });

  await tasks.skinChallenge();

  assert.equal(tokenStatus.value["token-1"], "completed");
  // 每局 = start + fight；初始 0 次 → 打满 10 次
  assert.equal(startCalls, 10, "应打满每日 10 次");
  assert.equal(fightCalls, 10, "每局一次 fight");
  assert.equal(
    logs.some((entry) => entry.message.includes("次数已用完")),
    true,
  );
});

test("skinChallenge recovers from 7900019 by re-opening the session", async () => {
  // 7900019「爬塔没有开启」= 没有进行中的会话（非活动未开启）→ 补 start 再战
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const commands = [];
  const logs = [];
  let startCalls = 0;
  let fightCalls = 0;

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);
      if (command === "towers_getinfo") {
        const cleared = fightCalls >= 2; // fight#2 赢后视为通关
        return {
          towerData: {
            actId: getTowerActId(),
            todayUseTickCnt: startCalls,
            levelRewardMap: cleared ? { 1008: 1 } : null,
            towerData: {
              1: { towerType: 1, fighting: false, actTowerLv: 8, winCnt: 0, maxWinCnt: 7 },
            },
          },
        };
      }
      if (command === "towers_start") {
        startCalls++;
        return { towerData: { todayUseTickCnt: startCalls } };
      }
      if (command === "towers_fight") {
        fightCalls++;
        if (fightCalls === 1) {
          // 首局异常丢失会话
          throw new Error("服务器错误: 7900019 - 爬塔没有开启");
        }
        // 补 start 后打赢通关
        return {
          todayUseTickCnt: startCalls,
          battleData: { result: { accept: { ext: { curHP: 0 } } } },
        };
      }
      // 领奖循环：第 2 次抛错模拟「领完」退出
      if (command === "activity_startactegame") {
        if (commands.filter((c) => c === "activity_startactegame").length >= 2) {
          throw new Error("已领完");
        }
        return { ok: true };
      }
      return { ok: true };
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksTower({
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 1 },
    batchSettings: { maxActive: 1 },
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: { success: () => {} },
    currentRunningTokenId,
  });

  await tasks.skinChallenge();

  assert.equal(tokenStatus.value["token-1"], "completed");
  // fight#1 报 7900019 → 补 start → fight#2 通关
  assert.equal(fightCalls, 2);
  assert.equal(startCalls, 2, "7900019 后应补发 start");
});

test("smart item handling claims first and alternates use with merge", async () => {
  const commands = [];
  let mergeInfoCalls = 0;
  let towerInfoCalls = 0;
  let openBoxCalls = 0;
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const pairGrid = {
    1: {
      1: { gridConfId: 0, gridItemId: 1001, isLock: false },
      2: { gridConfId: 0, gridItemId: 1001, isLock: false },
    },
  };

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);

      if (command === "mergebox_getinfo") {
        mergeInfoCalls++;
        if (mergeInfoCalls === 1) {
          return { mergeBox: { freeEnergy: 1 } };
        }
        if (mergeInfoCalls === 2) {
          return { mergeBox: { costTotalCnt: 0 } };
        }
        if (mergeInfoCalls === 3 || mergeInfoCalls === 6) {
          return { mergeBox: { gridMap: pairGrid, taskMap: {} } };
        }
        if (mergeInfoCalls === 5) {
          return { mergeBox: { costTotalCnt: 1 } };
        }
        return { mergeBox: { gridMap: {}, taskMap: {} } };
      }

      if (command === "evotower_getinfo") {
        towerInfoCalls++;
        return { evoTower: { lotteryLeftCnt: towerInfoCalls === 1 ? 2 : 1 } };
      }

      if (command === "mergebox_openbox") {
        openBoxCalls++;
        if (openBoxCalls === 2) {
          throw new Error("服务器错误: 12300040 - 没有空格子了");
        }
      }

      return { ok: true };
    },
    closeWebSocketConnection() {},
  };

  const tasks = createTasksTower({
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection: async () => {},
    releaseConnectionSlot: () => {},
    connectionQueue: { active: 0 },
    batchSettings: { maxActive: 1 },
    tokenStore,
    addLog: () => {},
    message: { success: () => {} },
    currentRunningTokenId,
  });

  await tasks.batchSmartItemHandling();

  assert.equal(tokenStatus.value["token-1"], "completed");
  assert.deepEqual(
    commands.filter((command) =>
      [
        "mergebox_claimfreeenergy",
        "mergebox_openbox",
        "mergebox_mergeitem",
      ].includes(command),
    ),
    [
      "mergebox_claimfreeenergy",
      "mergebox_openbox",
      "mergebox_openbox",
      "mergebox_mergeitem",
      "mergebox_openbox",
      "mergebox_mergeitem",
    ],
  );
});
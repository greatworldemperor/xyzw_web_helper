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

test("skinChallenge skips tokens whose tower activity is not open", async () => {
  // 2026-12-25 诊断（wss-diag 7900019 号）：未开启号 getinfo 无 levelRewardMap 字段
  // （body 仅 ~600B 极简模板），fight 必报 7900019「爬塔没有开启」。应跳过而非硬打。
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const logs = [];
  const commands = [];

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);
      if (command === "towers_getinfo") {
        // 未开启模板：无 levelRewardMap 字段，塔缺 pass/monsterMaxHp
        return {
          towerData: {
            actId: getTowerActId(),
            towerData: {
              1: { towerType: 1, fighting: false, actTowerLv: 8, winCnt: 0, maxWinCnt: 7 },
            },
          },
        };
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
  assert.equal(commands.includes("towers_start"), false);
  assert.equal(commands.includes("towers_fight"), false);
  assert.equal(
    logs.some((entry) => entry.message.includes("未开启")),
    true,
  );
});

test("skinChallenge aborts remaining bosses on 7900019 mid-fight", async () => {
  // 竞态兜底：getinfo 带 levelRewardMap 但 fight 报 7900019 → 跳过剩余 BOSS，
  // 不重试（确定性错误），任务 completed 而非 failed。
  const selectedTokens = { value: ["token-1"] };
  const tokens = { value: [{ id: "token-1", name: "测试角色" }] };
  const tokenStatus = { value: {} };
  const isRunning = { value: false };
  const shouldStop = { value: false };
  const currentRunningTokenId = { value: null };
  const logs = [];
  const commands = [];

  const tokenStore = {
    async sendMessageWithPromise(_tokenId, command) {
      commands.push(command);
      if (command === "towers_getinfo") {
        return {
          actId: getTowerActId(),
          levelRewardMap: {},
          towerData: {
            1: { towerType: 1, fighting: false, actTowerLv: 1, winCnt: 0, maxWinCnt: 0, monsterMaxHp: {}, pass: false },
          },
        };
      }
      if (command === "towers_fight") {
        throw new Error("服务器错误: 7900019 - 爬塔没有开启");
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
  assert.equal(commands.filter((c) => c === "towers_fight").length, 1, "7900019 不应重试");
  assert.equal(
    logs.some((entry) => entry.message.includes("7900019")),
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
    async sendMessageWithPromise(_tokenId, command, params) {
      commands.push(command);
      if (command === "towers_getinfo") {
        const cleared = fightCalls >= 2;
        return {
          towerData: {
            actId: getTowerActId(),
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
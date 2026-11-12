import assert from "node:assert/strict";
import test from "node:test";

import {
  createSharedConnectionCoordinator,
  flexibleTaskGroups,
  flexibleTasks,
  normalizeFlexibleTemplate,
  parseFlexibleTemplates,
  runWithBoundedConcurrency,
} from "../src/utils/batch/flexibleTemplate.js";
import {
  defaultSkinChallengeTargets,
  normalizeSkinChallengeTargets,
  selectSkinChallengeTargets,
} from "../src/utils/batch/skinChallengeUtils.js";

test("flexible task catalog includes hidden daily tasks and every batch action", () => {
  const taskIds = new Set(flexibleTasks.map((task) => task.value));
  const hiddenDailyTasks = [
    "daily.share",
    "daily.friendGold",
    "daily.freeRecruit",
    "daily.paidRecruit",
    "daily.freeGold",
    "daily.claimHangUp",
    "daily.openBox",
    "daily.resetBottleTimer",
    "daily.claimBottle",
    "daily.arena",
    "daily.legionBoss",
    "daily.dailyBoss",
    "daily.welfareSignIn",
    "daily.clubSignIn",
    "daily.discountGift",
    "daily.freeCardGift",
    "daily.permanentCardGift",
    "daily.claimEmail",
    "daily.collectionGift",
    "daily.freeGacha",
    "daily.freeFishing",
    "daily.genieSweep",
    "daily.freeGenieTickets",
    "daily.blackMarket",
    "daily.dream",
    "daily.deepSeaGenie",
    "daily.restoreFormation",
    "daily.dailyRewards",
    "daily.weeklyReward",
    "daily.passReward",
  ];
  const batchActions = [
    "batchStudy",
    "claimMondayWhiteJade",
    "appointPkRoomForGoldBrick",
    "activityBuyRecruitWeekReward",
    "activityClaimBoxWeekFreeRewards",
    // 2026-10-01 新增：宝箱周达标奖励（4 轮 → 4×珍珠），抓包实证 activity_claimweekactreward
    "activityClaimBoxWeekMilestoneRewards",
    "activityBuyBlackMarketWeek",
    "climbTower",
    "skinChallenge",
    "batchClaimPeachTasks",
    "batchBuyDreamItems",
    "batchFootballBet",
    "batchbaoku13",
    "batchbaoku45",
    "climbWeirdTower",
    "batchSmartItemHandling",
    "batchOpenBox",
    "batchSmartOpenBox",
    "batchOpenBoxByPoints",
    "batchClaimBoxPointReward",
    "batchFish",
    "batchRecruit",
    "batchHeroUpgrade",
    "batchBookUpgrade",
    "batchClaimStarRewards",
    // 2026-09-28 新增：英雄升星→图鉴升星→领图鉴奖励 的顺序链（单角色一次连接做完）
    "batchResourceUpgradeChain",
    // 2026-09-28 新增：清空背包可消耗道具（30a 抓包实证清单；单次上限 999 分批）
    "batchClearItems",
    "legion_storebuygoods",
    "legionStoreBuySkinCoins",
    // 2026-10-24 新增：批量启动功法（每期结束后 hangUpBeginTime 归 0，
    // 直接 legacy_claimhangup 会报错，必须先 beginhangup）。
    "batchLegacyStartHangUp",
    "batchLegacyClaim",
    "batchLegacyGiftSendEnhanced",
    "batchTopUpFish",
    "batchTopUpArena",
    // 2026-11-01 新增：智能补齐（按每日任务底线倒推今日目标），与上面两个并存
    "batchSmartTopUpFish",
    "batchSmartTopUpArena",
    "batchWarGuessCheer",
    // 2026-10-15 新增：盐场「赛季淘汰赛助威」（天工投票），落在「临时活动」分组。
    // 该分组因逍遥津下线而空壳，本次重新启用；活动结束后按先例移除任务项。
    "batchSeasonOutCheer",
    // 2026-10-16 新增：周年庆每日奖励（actId 2610169 的 5 个每日奖励），
    // 同样落在「临时活动」分组；活动轮换后更新 tasksAnnDaily.js 常量或移除。
    "batchAnnDailyClaim",
    // 2026-10-17 新增：周年庆一次性奖励 + 每日签到助力 + 闯关打BOSS
    // （actId 2610167 / celebrate / towers actId 2610163），抓包实证
    // local-data/anniversary/ann_daily_boss_full.jsonl，同落「临时活动」分组。
    "batchAnnOneTimeReward",
    "batchAnnCelebrateClaim",
    "batchAnnBossFight",
    // 2026-10-22 新增：周年庆抽奖（十连/单抽 + 碎片换鱼珠），同落「临时活动」分组。
    // 「特别奖」是二选一，刻意不做成任务。
    "batchAnnLotteryDraw",
    // 2026-10-29 新增：周年庆每周奖励（一键 = 战令周任务 06~14 门槛表领取 +
    // 「放入胶卷」用光 5290 的 photo 指针循环），同落「临时活动」分组。
    // 取代 10-22 的 batchAnnWeekTaskClaim / batchAnnPuzzleExchange 两个独立任务。
    "batchAnnWeekReward",
    // ⚠️ 逍遥津的 7 个任务（xiaoyaojinAll / DailyTask / PassChest / PassRewards /
    //    OneTimeGift / SignReward / Lottery）已于 2026-09-26 活动结束后下线，
    //    从「临时活动」分组移除；源码仍在 utils/batch/tasksXiaoyaojin.js，下期可接回。
    //    金鱼（goldenfishUseItem）同样刻意不在自由/定时模板里（master 2026-09-25 指示）。
  // 2026-11-13 自动洗练：登记在独立分组，但运行时由页面
  // getFlexibleTaskUnavailableReason("autoRefine") 恒跳过 —— 该任务必须账号间
  // 顺序执行且依赖标签页参数，与自由模板的有界并发调度语义冲突。
  "autoRefine",
  ];

  [...hiddenDailyTasks, ...batchActions].forEach((taskId) =>
    assert.equal(taskIds.has(taskId), true, `missing task: ${taskId}`),
  );
  assert.equal(
    flexibleTasks.filter((task) => task.kind === "batch").length,
    batchActions.length,
  );
  assert.equal(
    flexibleTasks.filter((task) => task.kind === "daily").length,
    hiddenDailyTasks.length,
  );
  assert.equal(taskIds.size, flexibleTasks.length);
  [
    "daily.addHangUpTime",
    "daily.collectionReward",
    "claimHangUpRewards",
    "batchAddHangUpTime",
    "batchclubsign",
    "batcharenafight",
    "store_purchase",
    "collection_claimfreereward",
    "batchGenieSweep",
    "batchmengjing",
    "batchClaimFreeEnergy",
    // batchFishAutoMerge（一键合并鱼）2026-09-30 master 拍板不进自由/定时模板：
    // 合并鱼是一次性操作不是日常，入口只保留批量日常页「资源」栏按钮
    "batchFishAutoMerge",
  ].forEach((taskId) => assert.equal(taskIds.has(taskId), false, `removed task remains: ${taskId}`));
  assert.equal(
    flexibleTaskGroups.some((group) => group.name === "routine"),
    false,
  );

  const dailyGroup = flexibleTaskGroups.find((group) => group.name === "daily");
  assert.deepEqual(
    dailyGroup.tasks.filter((task) => task.kind === "batch").map((task) => task.value),
    ["batchStudy"],
  );
});

test("normalization migrates removed duplicate task IDs to canonical tasks", () => {
  const normalized = normalizeFlexibleTemplate({
    id: "legacy-duplicates",
    name: "legacy duplicates",
    selectedTasks: [
      "daily.claimHangUp",
      "daily.addHangUpTime",
      "claimHangUpRewards",
      "batchAddHangUpTime",
      "daily.collectionReward",
      "collection_claimfreereward",
      "daily.genieSweep",
      "batchGenieSweep",
      "batchClaimFreeEnergy",
      "batchSmartItemHandling",
      "batchmengjing",
    ],
  });

  assert.deepEqual(normalized.selectedTasks, [
    "daily.claimHangUp",
    "daily.collectionGift",
    "daily.genieSweep",
    "batchSmartItemHandling",
    "daily.dream",
  ]);
});

test("normalization combines legacy weird-tower item tasks", () => {
  const normalized = normalizeFlexibleTemplate({
    id: "weird-tower",
    name: "weird tower",
    selectedTasks: ["batchUseItems", "batchMergeItems", "batchSmartItemHandling"],
  });

  assert.deepEqual(normalized.selectedTasks, ["batchSmartItemHandling"]);
});

test("normalization removes unknown and duplicate task ids while merging settings", () => {
  const normalized = normalizeFlexibleTemplate({
    id: "template-1",
    name: "  morning  ",
    selectedTasks: ["daily.share", "unknown", "daily.share", "batchStudy"],
    settings: { bossTimes: 4 },
  });

  assert.deepEqual(normalized.selectedTasks, ["daily.share", "batchStudy"]);
  assert.equal(normalized.name, "morning");
  assert.equal(normalized.settings.bossTimes, 4);
  assert.equal(normalized.settings.boxCount, 100);
});

test("normalization clamps imported settings and rejects invalid options", () => {
  const normalized = normalizeFlexibleTemplate({
    id: "unsafe-settings",
    name: "unsafe",
    selectedTasks: ["batchOpenBox"],
    settings: {
      bossTimes: -5,
      boxType: 9999,
      boxCount: 999999,
      footballPick: "2",
      legacyRecipientId: -1,
      warGuessCoin: 50,
      seasonOutCheerLegionId: "378071",
    },
  });

  assert.equal(normalized.settings.bossTimes, 0);
  assert.equal(normalized.settings.boxType, 2001);
  assert.equal(normalized.settings.boxCount, 10000);
  assert.equal(normalized.settings.footballPick, 2);
  assert.equal(normalized.settings.legacyRecipientId, null);
  assert.equal(normalized.settings.warGuessCoin, 20);
  // 字符串 ID 归一为 number；非法值回落 null
  assert.equal(normalized.settings.seasonOutCheerLegionId, 378071);
  assert.equal(
    normalizeFlexibleTemplate({
      id: "bad-cheer-id",
      name: "bad",
      selectedTasks: [],
      settings: { seasonOutCheerLegionId: -3 },
    }).settings.seasonOutCheerLegionId,
    null,
  );
});

test("skin challenge only selects explicitly configured uncleared bosses", () => {
  assert.deepEqual(defaultSkinChallengeTargets, []);
  assert.deepEqual(normalizeSkinChallengeTargets(["3", 3, 9, 0, 1]), [1, 3]);

  assert.deepEqual(
    selectSkinChallengeTargets(
      [1, 2, 3, 4, 5, 6],
      ["2", 4],
      (towerType) => towerType === 2,
    ),
    [4],
  );
  assert.deepEqual(
    selectSkinChallengeTargets(
      [1, 2, 3, 4, 5, 6],
      [],
      () => false,
    ),
    [],
  );
});

test("persisted templates fail closed when storage is malformed", () => {
  assert.deepEqual(parseFlexibleTemplates("not-json"), []);
  assert.deepEqual(parseFlexibleTemplates({}), []);
  assert.equal(
    parseFlexibleTemplates(
      JSON.stringify([
        { id: "valid", name: "有效", selectedTasks: ["daily.share"] },
        { id: "missing-name", selectedTasks: [] },
      ]),
    ).length,
    1,
  );
});

test("concurrent tasks share one connection lifecycle per token", async () => {
  const calls = [];
  const coordinator = createSharedConnectionCoordinator({
    acquireSlot: async (tokenId) => calls.push(`acquire:${tokenId}`),
    connect: async (tokenId) => calls.push(`connect:${tokenId}`),
    close: async (tokenId) => calls.push(`close:${tokenId}`),
    releaseSlot: (tokenId) => calls.push(`release:${tokenId}`),
  });

  await Promise.all([
    coordinator.ensureConnection("role-1"),
    coordinator.ensureConnection("role-1"),
    coordinator.ensureConnection("role-1"),
  ]);
  await coordinator.cleanup();
  await coordinator.cleanup();

  assert.deepEqual(calls, [
    "acquire:role-1",
    "connect:role-1",
    "close:role-1",
    "release:role-1",
  ]);
});

test("a failed connection releases its slot and can be retried", async () => {
  const calls = [];
  let connectionAttempt = 0;
  const coordinator = createSharedConnectionCoordinator({
    acquireSlot: async (tokenId) => calls.push(`acquire:${tokenId}`),
    connect: async (tokenId) => {
      connectionAttempt++;
      calls.push(`connect:${tokenId}:${connectionAttempt}`);
      if (connectionAttempt === 1) throw new Error("temporary failure");
    },
    close: async (tokenId) => calls.push(`close:${tokenId}`),
    releaseSlot: (tokenId) => calls.push(`release:${tokenId}`),
  });

  await assert.rejects(
    coordinator.ensureConnection("role-1"),
    /temporary failure/,
  );
  await coordinator.ensureConnection("role-1");
  await coordinator.cleanup();

  assert.deepEqual(calls, [
    "acquire:role-1",
    "connect:role-1:1",
    "close:role-1",
    "release:role-1",
    "acquire:role-1",
    "connect:role-1:2",
    "close:role-1",
    "release:role-1",
  ]);
});

// ===== 有界并发工作队列（2026-11-08 收菜批量卡顿修复）=====

test("runWithBoundedConcurrency: 一个卡住的账号不再阻塞其余账号", async () => {
  let releaseStuck;
  const stuckGate = new Promise((resolve) => {
    releaseStuck = resolve;
  });
  const done = [];
  let running = 0;
  let maxRunning = 0;

  const promise = runWithBoundedConcurrency(
    ["stuck", "a", "b", "c", "d"],
    2,
    async (item) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      if (item === "stuck") await stuckGate;
      done.push(item);
      running -= 1;
    },
  );

  // 旧「固定批次 + Promise.all」模型下，stuck 会让 a 陪等整轮；
  // 新模型里另一个 worker 会把 a/b/c/d 全部推完。
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(done, ["a", "b", "c", "d"]);
  assert.equal(running, 1, "只剩卡住的那个账号还在跑");

  releaseStuck();
  await promise;

  assert.equal(maxRunning, 2, "并发不超过上限");
  assert.ok(done.includes("stuck"));
});

test("runWithBoundedConcurrency: 并发上限、空队列与 limit 夹紧", async () => {
  assert.deepEqual(await runWithBoundedConcurrency([], 3, async () => {}), []);

  let running = 0;
  let maxRunning = 0;
  const seen = [];
  await runWithBoundedConcurrency([1, 2, 3, 4, 5], 3, async (item) => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(item);
    running -= 1;
  });
  assert.equal(maxRunning, 3);
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);

  // limit 非法值 → 夹紧到至少 1，不会创建 0 个 worker 导致任务被跳过
  const zeroSeen = [];
  await runWithBoundedConcurrency(["x"], 0, async (item) => zeroSeen.push(item));
  assert.deepEqual(zeroSeen, ["x"]);
});

test("runWithBoundedConcurrency: worker 抛错不影响其他账号，并回传失败清单", async () => {
  const seen = [];
  const failures = await runWithBoundedConcurrency(
    ["ok-1", "bad", "ok-2", "ok-3"],
    2,
    async (item) => {
      if (item === "bad") throw new Error("boom");
      seen.push(item);
    },
  );

  assert.deepEqual([...seen].sort(), ["ok-1", "ok-2", "ok-3"]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].item, "bad");
  assert.match(failures[0].error.message, /boom/);
});

test("runWithBoundedConcurrency: shouldStop 命中后不再取剩余账号", async () => {
  const seen = [];
  let stopped = false;
  await runWithBoundedConcurrency(
    ["a", "b", "c", "d"],
    1,
    async (item) => {
      seen.push(item);
      if (item === "b") stopped = true;
    },
    { shouldStop: () => stopped },
  );

  assert.deepEqual(seen, ["a", "b"]);
});

test("runWithBoundedConcurrency: beforeNext 每次取号前执行，返回 false 即停止", async () => {
  const seen = [];
  let calls = 0;
  await runWithBoundedConcurrency(
    ["a", "b", "c", "d"],
    2,
    async (item) => {
      seen.push(item);
    },
    {
      beforeNext: async () => {
        calls += 1;
        return calls <= 2;
      },
    },
  );

  assert.equal(seen.length, 2, "第三次取号前关闸，后面两个账号不再启动");
  assert.ok(calls >= 3);
});

test("runWithBoundedConcurrency: beforeNext 抛错被隔离，不会让调度 reject", async () => {
  const failures = await runWithBoundedConcurrency(
    ["a", "b"],
    2,
    async () => {},
    {
      beforeNext: async () => {
        throw new Error("gate down");
      },
    },
  );

  assert.equal(failures.length, 2);
  assert.equal(failures[0].item, null);
  assert.match(failures[0].error.message, /gate down/);
});
import { normalizeSkinChallengeTargets } from "./skinChallengeUtils.js";

export const FLEXIBLE_TEMPLATE_STORAGE_KEY = "flexible-task-templates";
export const FLEXIBLE_TEMPLATE_VERSION = 1;

const dailyTask = (value, label) => ({ value, label, kind: "daily" });
const batchTask = (value, label, options = {}) => ({
  value,
  label,
  kind: "batch",
  handler: value,
  ...options,
});

export const flexibleTaskGroups = [
  {
    name: "daily",
    label: "完整日常",
    tasks: [
      dailyTask("daily.share", "分享一次游戏"),
      dailyTask("daily.friendGold", "赠送好友金币"),
      dailyTask("daily.freeRecruit", "免费招募"),
      dailyTask("daily.paidRecruit", "付费招募"),
      dailyTask("daily.freeGold", "免费点金3次"),
      dailyTask("daily.claimHangUp", "领取挂机并加钟"),
      dailyTask("daily.openBox", "智能开箱"),
      dailyTask("daily.resetBottleTimer", "重置盐罐计时"),
      dailyTask("daily.claimBottle", "领取盐罐奖励"),
      dailyTask("daily.arena", "竞技场战斗3次"),
      dailyTask("daily.legionBoss", "军团BOSS"),
      dailyTask("daily.dailyBoss", "每日BOSS3次"),
      dailyTask("daily.welfareSignIn", "福利签到"),
      dailyTask("daily.clubSignIn", "俱乐部签到"),
      dailyTask("daily.discountGift", "领取每日礼包"),
      dailyTask("daily.freeCardGift", "领取免费礼包"),
      dailyTask("daily.permanentCardGift", "领取永久卡礼包"),
      dailyTask("daily.claimEmail", "领取邮件奖励"),
      dailyTask("daily.collectionGift", "领取珍宝阁礼包"),
      dailyTask("daily.freeGacha", "免费扭蛋"),
      dailyTask("daily.freeFishing", "免费钓鱼3次"),
      dailyTask("daily.genieSweep", "四国灯神免费扫荡"),
      dailyTask("daily.freeGenieTickets", "领取免费扫荡券3次"),
      dailyTask("daily.blackMarket", "智能黑市购物"),
      dailyTask("daily.dream", "咸王梦境（选择阵容）"),
      dailyTask("daily.deepSeaGenie", "深海灯神免费扫荡"),
      dailyTask("daily.restoreFormation", "还原初始阵容"),
      dailyTask("daily.dailyRewards", "领取每日任务积分及完成奖励"),
      dailyTask("daily.weeklyReward", "领取周常任务奖励"),
      dailyTask("daily.passReward", "领取通行证奖励"),
      batchTask("batchStudy", "一键答题"),
    ],
  },
  {
    name: "dungeon",
    label: "副本",
    tasks: [
      batchTask("climbTower", "一键爬塔"),
      batchTask("skinChallenge", "一键换皮闯关"),
      batchTask("batchClaimPeachTasks", "一键领取蟠桃园任务"),
      batchTask("batchBuyDreamItems", "梦境商店购买商品"),
      batchTask("batchFootballBet", "盐杯竞猜（使用模板选项）", {
        requires: "footballBet",
      }),
    ],
  },
  {
    name: "treasury",
    label: "宝库",
    tasks: [
      batchTask("batchbaoku13", "一键宝库前3层"),
      batchTask("batchbaoku45", "一键宝库4、5层"),
    ],
  },
  {
    name: "weirdTower",
    label: "怪异塔",
    tasks: [
      batchTask("climbWeirdTower", "一键爬怪异塔"),
      batchTask("batchSmartItemHandling", "智能领取并处理道具"),
    ],
  },
  {
    name: "resource",
    label: "资源",
    tasks: [
      batchTask("claimMondayWhiteJade", "领取周一白玉"),
      batchTask("appointPkRoomForGoldBrick", "预约比赛拿金砖"),
      batchTask("activityBuyRecruitWeekReward", "招募周一次性奖励"),
      batchTask("activityClaimBoxWeekFreeRewards", "宝箱周免费奖励"),
      // 宝箱周「达标」奖励（4 轮 → 4×珍珠）：2026-10-01 新增，抓包实证
      // local-data/misc/clear_inventory.jsonl（activity_claimweekactreward）
      batchTask("activityClaimBoxWeekMilestoneRewards", "宝箱周达标奖励（珍珠）"),
      batchTask("activityBuyBlackMarketWeek", "黑市周奖励"),
      batchTask("batchOpenBox", "批量开箱", { scheduledArgument: true }),
      batchTask("batchSmartOpenBox", "智能开箱"),
      batchTask("batchOpenBoxByPoints", "批量按积分开箱", {
        scheduledArgument: true,
      }),
      batchTask("batchClaimBoxPointReward", "领取宝箱积分"),
      batchTask("batchFish", "批量钓鱼", { scheduledArgument: true }),
      batchTask("batchRecruit", "批量招募", { scheduledArgument: true }),
      batchTask("batchHeroUpgrade", "一键英雄升星"),
      batchTask("batchBookUpgrade", "一键图鉴升星"),
      batchTask("batchClaimStarRewards", "一键领取图鉴奖励"),
      // 🔴 master 2026-09-28：三步有因果链（英雄升星→得图鉴→图鉴升星→得奖励），
      // 必须对当前角色一次连接按序做完，避免按功能遍历角色来回连断触发限流
      batchTask("batchResourceUpgradeChain", "一键升星领奖链（英雄→图鉴→奖励）"),
      // 🔴 master 2026-09-28：清空背包可消耗道具（清单=30a 抓包实证 27 种）。
      // ⚠️ item_openpack 单次上限 999 自动分批；金鱼收尾前勿跑（清单含 5287）
      batchTask("batchClearItems", "一键清空道具（资源兑现）"),
      // ⚠️ 一键合并鱼（batchFishAutoMerge，2026-09-30）刻意**不进**自由/定时模板 ——
      // master 拍板：合并鱼是一次性操作不是日常（与金鱼 goldenfishUseItem 同待遇），
      // 入口只保留批量日常页「资源」栏按钮。
      batchTask("legion_storebuygoods", "一键购买四圣碎片"),
      batchTask("legionStoreBuySkinCoins", "一键购买俱乐部5皮肤币"),
    ],
  },
  {
    name: "legacy",
    label: "功法",
    tasks: [
      // 🔴 每期功法结束后必须先启动才能领取（hangUpBeginTime 归 0，直接领取报错）。
      //    排序上要排在「批量功法残卷领取」之前（2026-10-24，抓包 gongfa_start.jsonl）。
      batchTask("batchLegacyStartHangUp", "批量启动功法"),
      batchTask("batchLegacyClaim", "批量功法残卷领取"),
      batchTask("batchLegacyGiftSendEnhanced", "批量功法残卷赠送", {
        scheduledArgument: true,
        requires: "legacyGift",
      }),
    ],
  },
  {
    name: "monthly",
    label: "月度与活动",
    tasks: [
      batchTask("batchTopUpFish", "一键钓鱼补齐"),
      batchTask("batchTopUpArena", "一键竞技场补齐"),
      // 2026-11-01 新增：智能补齐（按每日任务底线倒推今日目标）
      batchTask("batchSmartTopUpFish", "智能钓鱼补齐"),
      batchTask("batchSmartTopUpArena", "智能竞技场补齐"),
      batchTask("batchWarGuessCheer", "月赛助威", { requires: "warGuess" }),
    ],
  },
  {
    // 「临时活动」分组：限时活动入口（逍遥津 7 任务 2026-09-26 下线后留下的空壳分组）。
    // 2026-10-15 接入盐场「赛季淘汰赛助威」（天工投票，抓包实证）。
    // ⚠️ 活动结束后按逍遥津先例把分组与任务项一并移除，源码与测试保留。
    name: "temporary",
    label: "临时活动",
    tasks: [
      batchTask("batchSeasonOutCheer", "赛季淘汰赛助威", {
        requires: "seasonOutCheer",
      }),
      // 周年庆每日奖励（2026-10-16 接入）：actId 2610169 的 5 个每日奖励，无额外参数
      // ⚠️ 名字带「战令·5档」是为了和下面那条 celebrate「助力」区分——两者是**两套独立系统**，
      //    文本只差「/助力」两个字极易点错，2026-10-21 改名。
      batchTask("batchAnnDailyClaim", "领取周年庆每日奖励（战令·5档）"),
      // 周年庆一次性奖励 + 每日签到助力 + 闯关打BOSS（2026-10-17 接入，
      // 抓包实证 local-data/anniversary/ann_daily_boss_full.jsonl），无额外参数
      batchTask("batchAnnOneTimeReward", "领取周年庆一次性奖励"),
      batchTask("batchAnnCelebrateClaim", "领取周年庆助力奖励（签到+全服档+集卡）"),
      batchTask("batchAnnBossFight", "周年庆攻打BOSS"),
      // 周年庆抽奖（2026-10-22 接入，抓包实证 local-data/anniversary/ann_lottery.jsonl）：
      // 十连抽 → 券剩个位数转单抽 → 碎片满 10 换鱼珠。
      // ⚠️ 消耗积分的「特别奖」是二选一，master 手点，**刻意不做成任务**。
      batchTask("batchAnnLotteryDraw", "周年庆抽奖（抽券+碎片换鱼珠）"),
      // 周年庆每周奖励（2026-10-29 接入，抓包实证 local-data/anniversary/xyzw_1029.pcap）：
      // 一键 = 领战令周任务奖励（06~14 门槛表）+「放入胶卷」用光 5290（photo 指针循环，
      // 含部分投入/掉卡读卡）。一周一次；取代 10-22 的周任务/拼图两个独立任务。
      batchTask("batchAnnWeekReward", "领取周年庆每周奖励"),
    ],
  },
  // 逍遥津（"临时活动" 分组）已于 2026-09-26 活动结束后下线：
  // 分组与任务项一并移除。源码与测试保留（utils/batch/tasksXiaoyaojin.js +
  // utils/xiaoyaojinPlan.js + test/xiaoyaojinPlan.test.js + test/tasksXiaoyaojinCoupon.test.js），
  // 下期活动若要接回，恢复本分组 + 页面「临时活动」标签页的按钮接线即可。
  {
    // 自动洗练（2026-11-13）：登记在此仅为满足「导出函数 ≠ 有入口」的第五处接线。
    // 该任务必须账号间顺序执行且不并发，依赖标签页里的武将/属性/百分比配置，
    // 与自由模板的有界并发调度语义冲突 —— 运行时由
    // getFlexibleTaskUnavailableReason("autoRefine") 恒跳过，只在「自动洗练」标签页单独执行。
    name: "autoRefine",
    label: "自动洗练",
    tasks: [batchTask("autoRefine", "自动洗练（请在标签页单独执行）")],
  },
];

export const flexibleTasks = flexibleTaskGroups.flatMap((group) =>
  group.tasks.map((task) => ({ ...task, group: group.name })),
);

const flexibleTaskIds = new Set(flexibleTasks.map((task) => task.value));

const legacyFlexibleTaskAliases = {
  "daily.addHangUpTime": "daily.claimHangUp",
  "daily.collectionReward": "daily.collectionGift",
  claimHangUpRewards: "daily.claimHangUp",
  batchAddHangUpTime: "daily.claimHangUp",
  resetBottles: "daily.resetBottleTimer",
  batchlingguanzi: "daily.claimBottle",
  batchclubsign: "daily.clubSignIn",
  batcharenafight: "daily.arena",
  store_purchase: "daily.blackMarket",
  collection_claimfreereward: "daily.collectionGift",
  batchGenieSweep: "daily.genieSweep",
  batchmengjing: "daily.dream",
  batchClaimFreeEnergy: "batchSmartItemHandling",
  batchUseItems: "batchSmartItemHandling",
  batchMergeItems: "batchSmartItemHandling",
};

export const defaultFlexibleTemplateSettings = {
  towerFormation: "current",
  bossFormation: 1,
  bossTimes: 2,
  skinChallengeTargets: [],
  boxType: 2001,
  boxCount: 100,
  targetBoxPoints: 1000,
  fishType: 1,
  fishCount: 100,
  recruitCount: 100,
  weirdTowerMaxClimb: 100,
  footballPick: 3,
  legacyRecipientId: null,
  legacyGiftQuantity: 10,
  warGuessLegionId: null,
  warGuessCoin: 20,
  // 赛季淘汰赛助威（天工投票）：目标俱乐部ID；每账号每届仅可助威一次
  seasonOutCheerLegionId: null,
  blackMarketGoodsKeys: [],
  blackMarketGoodsTitles: [],
};

const normalizeEnum = (value, allowedValues, fallback) => {
  const numericValue = Number(value);
  return allowedValues.includes(numericValue) ? numericValue : fallback;
};

const normalizeInteger = (value, minimum, maximum, fallback) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.trunc(numericValue)));
};

const normalizeOptionalId = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const numericValue = Number(value);
  if (!Number.isSafeInteger(numericValue) || numericValue <= 0) return null;
  return numericValue;
};

// 黑市周商品勾选：key 形如 "9:3"（activityId:goodsIndex），title 为展示用快照
const normalizeBlackMarketKeys = (value) => {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item) => typeof item === "string" && /^\d+:\d+$/.test(item),
      ),
    ),
  ];
};

const normalizeBlackMarketTitles = (value) => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "")).slice(0, 64);
};

// 阵容字段：允许"current"（维持当前，不切换阵容）
const normalizeFormation = (value, fallback) => {
  if (value === "current") return "current";
  return normalizeEnum(value, [1, 2, 3, 4, 5, 6], fallback);
};

export const normalizeFlexibleTemplateSettings = (settings) => {
  const source = settings && typeof settings === "object" ? settings : {};
  const defaults = defaultFlexibleTemplateSettings;

  return {
    ...defaults,
    ...source,
    towerFormation: normalizeFormation(
      source.towerFormation,
      defaults.towerFormation,
    ),
    bossFormation: normalizeFormation(
      source.bossFormation,
      defaults.bossFormation,
    ),
    bossTimes: normalizeInteger(
      source.bossTimes,
      0,
      4,
      defaults.bossTimes,
    ),
    skinChallengeTargets: normalizeSkinChallengeTargets(
      source.skinChallengeTargets,
    ),
    boxType: normalizeEnum(
      source.boxType,
      [2001, 2002, 2003, 2004],
      defaults.boxType,
    ),
    boxCount: normalizeInteger(
      source.boxCount,
      10,
      10000,
      defaults.boxCount,
    ),
    targetBoxPoints: normalizeInteger(
      source.targetBoxPoints,
      1,
      1000000,
      defaults.targetBoxPoints,
    ),
    fishType: normalizeEnum(
      source.fishType,
      [1, 2],
      defaults.fishType,
    ),
    fishCount: normalizeInteger(
      source.fishCount,
      10,
      10000,
      defaults.fishCount,
    ),
    recruitCount: normalizeInteger(
      source.recruitCount,
      10,
      10000,
      defaults.recruitCount,
    ),
    weirdTowerMaxClimb: normalizeInteger(
      source.weirdTowerMaxClimb,
      1,
      10000,
      defaults.weirdTowerMaxClimb,
    ),
    footballPick: normalizeEnum(
      source.footballPick,
      [1, 2, 3],
      defaults.footballPick,
    ),
    legacyRecipientId: normalizeOptionalId(source.legacyRecipientId),
    legacyGiftQuantity: normalizeInteger(
      source.legacyGiftQuantity,
      1,
      9999,
      defaults.legacyGiftQuantity,
    ),
    warGuessLegionId: normalizeOptionalId(source.warGuessLegionId),
    warGuessCoin: normalizeInteger(
      source.warGuessCoin,
      1,
      20,
      defaults.warGuessCoin,
    ),
    seasonOutCheerLegionId: normalizeOptionalId(source.seasonOutCheerLegionId),
    blackMarketGoodsKeys: normalizeBlackMarketKeys(
      source.blackMarketGoodsKeys,
    ),
    blackMarketGoodsTitles: normalizeBlackMarketTitles(
      source.blackMarketGoodsTitles,
    ),
  };
};

export const normalizeFlexibleTaskIds = (taskIds) => {
  if (!Array.isArray(taskIds)) return [];

  return [
    ...new Set(
      taskIds.map((taskId) => legacyFlexibleTaskAliases[taskId] || taskId),
    ),
  ].filter((taskId) => flexibleTaskIds.has(taskId));
};

export const normalizeFlexibleTemplate = (template) => {
  if (!template || typeof template !== "object") return null;

  return {
    ...template,
    version: FLEXIBLE_TEMPLATE_VERSION,
    name: typeof template.name === "string" ? template.name.trim() : "",
    selectedTasks: normalizeFlexibleTaskIds(template.selectedTasks),
    settings: normalizeFlexibleTemplateSettings(template.settings),
  };
};

export const parseFlexibleTemplates = (rawTemplates) => {
  try {
    const parsed =
      typeof rawTemplates === "string"
        ? JSON.parse(rawTemplates)
        : rawTemplates;

    if (!Array.isArray(parsed)) return [];

    return parsed
      .map(normalizeFlexibleTemplate)
      .filter((template) => template?.id && template.name);
  } catch {
    return [];
  }
};

export const getFlexibleTask = (taskId) =>
  flexibleTasks.find((task) => task.value === taskId) || null;

export const getFlexibleTemplateTaskCount = (template) =>
  normalizeFlexibleTaskIds(template?.selectedTasks).length;

export const createSharedConnectionCoordinator = ({
  acquireSlot,
  connect,
  close,
  releaseSlot,
}) => {
  const connections = new Map();
  const acquiredTokenIds = new Set();

  const ensureConnection = (tokenId) => {
    if (!connections.has(tokenId)) {
      const connection = (async () => {
        await acquireSlot(tokenId);
        acquiredTokenIds.add(tokenId);
        try {
          return await connect(tokenId);
        } catch (error) {
          connections.delete(tokenId);
          acquiredTokenIds.delete(tokenId);
          try {
            await close(tokenId);
          } finally {
            releaseSlot(tokenId);
          }
          throw error;
        }
      })();
      connections.set(tokenId, connection);
    }

    return connections.get(tokenId);
  };

  const cleanup = async () => {
    const tokenIds = [...acquiredTokenIds];
    acquiredTokenIds.clear();
    connections.clear();

    await Promise.all(
      tokenIds.map(async (tokenId) => {
        try {
          await close(tokenId);
        } finally {
          releaseSlot(tokenId);
        }
      }),
    );
  };

  return {
    ensureConnection,
    cleanup,
  };
};

/**
 * 有界并发工作队列（2026-11-08 收菜批量卡顿修复）。
 *
 * 旧模型：按 maxActive 切固定批次，每批 `Promise.all` 必须全部结束才换下一批。
 * 一个账号撞 200350 进限流等待，整批 9 个槽位和后面 142 个账号全部陪等，
 * 151 个账号被放大成「批数 × 冷却间隔」（实测第一批 67s、第二批 158s，而收菜本身
 * 每个号不到 2 秒）。
 *
 * 新模型：N 个 worker 从共享队列取号，一个号跑完立刻取下一个，没有批次屏障。
 * 非限流时，长尾账号不再拖累跑得快的账号。
 *
 * 🔴 2026-11-09 修正：限流按 IP 计，不按账号，所以「其余 worker 继续推进」
 *    在撞限流时反而是坏事 —— 会往同一个配额窗口继续塞登录帧。因此补上
 *    beforeNext 钩子，由调用方注入【全局闸门】：任一账号撞限流就一起停取号，
 *    统一冷却后再全局错峰放行。
 *
 * worker 抛错不会打断其他 worker（收集到 failures 返回），由调用方决定记失败清单
 * 还是延后补跑 —— 刻意不在这里自动重跑，避免收菜类命令被重复执行。
 */
export const runWithBoundedConcurrency = async (
  items,
  limit,
  worker,
  { shouldStop, onError, beforeNext } = {},
) => {
  const queue = Array.from(items ?? []);
  const requested = Math.max(1, Math.trunc(Number(limit) || 1));
  const size = Math.min(requested, queue.length || 1);
  const failures = [];

  const runners = Array.from({ length: size }, async () => {
    while (queue.length > 0) {
      if (shouldStop?.()) return;
      // 取号前过闸门：等待 IP 冷却 + 抢占一个全局错峰放行时刻。
      // 返回 false（shouldStop 命中）或抛错就结束本 worker，不空转。
      if (beforeNext) {
        try {
          const proceed = await beforeNext();
          if (proceed === false) return;
        } catch (error) {
          failures.push({ item: null, error });
          return;
        }
      }
      // 等待期间可能已被别的 worker 取空 / 用户点了停止
      if (shouldStop?.() || queue.length === 0) return;
      const item = queue.shift();
      try {
        await worker(item);
      } catch (error) {
        failures.push({ item, error });
        try {
          onError?.(item, error);
        } catch {
          /* 记日志失败不影响调度 */
        }
      }
    }
  });

  await Promise.all(runners);
  return failures;
};
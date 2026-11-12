/**
 * 装备淬炼（洗练）共享常量与纯函数
 *
 * 来源：src/components/cards/RefineHelperCard.vue（洗练助手，单号手动版）
 * 用途：批量页「自动洗练」标签页 + 后续复用。本文件保持零外部依赖，
 *       可被 node --test 直接 import（不要往里加 "@/..." 别名导入）。
 *
 * 口径（master 2026-11-13 拍板）：
 *  - 命中 = 任一孔 attrId 相同且 attrNum >= 玩家指定百分比；
 *  - 白玉 > 400000 才启动；每次淬炼按 100 白玉计，角色总预算 4000 次，
 *    四件装备共享，命中即停、剩余预算留给下一件；
 *  - 装备存在锁定孔位则整件跳过（否则服务端会扣彩玉 1023）；
 *  - 账号之间严格顺序执行、不并发，帧间隔由玩家设定。
 */

// —— 字典（与洗练助手 RefineHelperCard.vue:302-332 保持一致） ——
export const ATTR_MAP = {
  1: "攻击",
  2: "血量",
  3: "防御",
  4: "速度",
  5: "破甲",
  6: "破甲抵抗",
  7: "精准",
  8: "格挡",
  9: "减伤",
  10: "暴击",
  11: "暴击抵抗",
  12: "爆伤",
  13: "爆伤抵抗",
  14: "技能伤害",
  15: "免控",
  16: "眩晕免疫",
  17: "冰冻免疫",
  18: "沉默免疫",
  19: "流血免疫",
  20: "中毒免疫",
  21: "灼烧免疫",
};

export const PART_MAP = {
  1: "武器",
  2: "铠甲",
  3: "头冠",
  4: "坐骑",
};

export const EQUIP_PARTS = [1, 2, 3, 4];

// —— 资源与阈值 ——
export const WHITE_JADE_ITEM_ID = 1022;
export const COLOR_JADE_ITEM_ID = 1023;
/** 单次淬炼白玉消耗（master 口径），用于预算与余额估算 */
export const QUENCH_JADE_COST = 100;
/** 启动门槛：白玉必须「超过」40 万，代表有能力跑满 4000 次 */
export const MIN_JADE_TO_START = 400000;
/** 角色总预算：400000 / 100 = 4000 次，四件装备共享 */
export const MAX_QUENCH_PER_ROLE = 4000;
/** 武器（part=1）淬炼等级门槛，沿用洗练助手 */
export const WEAPON_MIN_LEVEL = 4000;
/** attrNum > 50 且未锁定的孔位 → 淬炼前须先 equipment_confirm 取 seed */
export const HIGH_ATTR_THRESHOLD = 50;
/** 连续失败/无有效响应的容忍次数，超过即停止以防空转 */
export const MAX_CONSECUTIVE_FAILURES = 3;
/** 每 N 次淬炼打一条进度日志，避免 4000 轮刷爆日志面板 */
export const PROGRESS_LOG_EVERY = 100;
export const DEFAULT_FRAME_DELAY_MS = 350;
export const MAX_FRAME_DELAY_MS = 10000;
/** 协议命令超时（与洗练助手一致） */
export const QUENCH_CMD_TIMEOUT_MS = 15000;

export const attrOptions = Object.entries(ATTR_MAP).map(([id, name]) => ({
  label: name,
  value: Number(id),
}));

/** Naive UI 武将下拉选项：155 个武将，可搜索 */
export const buildHeroOptions = (heroDict = {}) =>
  Object.entries(heroDict).map(([id, hero]) => ({
    label: `${hero?.name || id}（${id}）`,
    value: Number(id),
  }));

// —— 数值工具：显式判空，避免 Number(null) === 0 红线 ——
const toFiniteNumber = (value) => {
  if (value == null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

const toPositiveInt = (value) => {
  const num = toFiniteNumber(value);
  if (num == null || !Number.isInteger(num) || num <= 0) return null;
  return num;
};

/**
 * 读取背包里某道具数量。兼容对象结构 items[id] 与数组 [{itemId|id, quantity|num|count}]。
 * 找不到返回 0（不是 null）——启动门槛判断据此跳过角色。
 */
export function getItemQuantity(items, itemId) {
  if (items == null) return 0;
  const key = String(itemId);
  if (Array.isArray(items)) {
    const row = items.find(
      (entry) =>
        entry != null && String(entry.itemId ?? entry.id ?? "") === key,
    );
    if (!row) return 0;
    const num = toFiniteNumber(row.quantity ?? row.num ?? row.count);
    return num == null ? 0 : num;
  }
  if (typeof items === "object") {
    const entry = items[key] ?? items[itemId];
    if (entry == null) return 0;
    if (typeof entry === "number") return entry;
    if (typeof entry === "object") {
      const num = toFiniteNumber(entry.quantity ?? entry.num ?? entry.count);
      return num == null ? 0 : num;
    }
  }
  return 0;
}

const slotsOf = (quenches) => {
  if (!quenches || typeof quenches !== "object") return [];
  return Object.values(quenches).filter((slot) => slot != null);
};

const isSlotLocked = (slot) => Boolean(slot?.isLocked || slot?.locked);

/** 装备是否存在锁定孔位 → 整件跳过，避免消耗彩玉 */
export const hasLockedSlot = (quenches) =>
  slotsOf(quenches).some(isSlotLocked);

/** 是否存在 attrNum > 50 且未锁定的孔位 → 需要先发 equipment_confirm 取 seed */
export const hasHighAttrSlot = (quenches) =>
  slotsOf(quenches).some((slot) => {
    const num = toFiniteNumber(slot.attrNum);
    return num != null && num > HIGH_ATTR_THRESHOLD && !isSlotLocked(slot);
  });

/**
 * 命中判定：任一孔 attrId 相同且 attrNum >= 目标百分比。
 * 配置无效时一律返回 false——绝不允许 null/0 伪装成合法阈值造成「随便一洗就命中」。
 */
export function hasTargetAttr(quenches, attrId, attrValue) {
  const targetId = toPositiveInt(attrId);
  const targetNum = toFiniteNumber(attrValue);
  if (targetId == null || targetNum == null || targetNum <= 0) return false;
  return slotsOf(quenches).some((slot) => {
    const slotId = toFiniteNumber(slot.attrId);
    const slotNum = toFiniteNumber(slot.attrNum);
    return slotId === targetId && slotNum != null && slotNum >= targetNum;
  });
}

/** 从 equipment_confirm 响应里提取 seed（洗练助手的三种格式兜底） */
export function extractSeedFromConfirm(result, heroId, part) {
  if (!result || typeof result !== "object") return 0;
  const heroes = result.role?.heroes;
  const hero = heroes?.[String(heroId)] ?? heroes?.[Number(heroId)];
  const equip = hero?.equipment;
  const candidates = [
    equip?.[String(part)]?.seed,
    equip?.[Number(part)]?.seed,
    result.seed,
    result.equipment?.seed,
  ];
  for (const candidate of candidates) {
    const num = toFiniteNumber(candidate);
    if (num != null) return num;
  }
  return 0;
}

/**
 * 从 equipment_quench 响应里取最新装备数据。
 * 返回 null 表示「响应里没有可用的孔位数据」——与洗练助手不同，这里刻意不做
 * 「拿旧装备兜底」，否则会拿旧孔位反复判定造成死循环；由 handler 计入连续失败。
 */
export function parseEquipFromQuenchResp(result, heroId, part, prevEquip = null) {
  if (!result || typeof result !== "object") return null;
  const heroes = result.role?.heroes;
  const hero = heroes?.[String(heroId)] ?? heroes?.[Number(heroId)];
  const equipFromHero =
    hero?.equipment?.[String(part)] ?? hero?.equipment?.[Number(part)];
  const candidates = [result.equipment, equipFromHero];
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object" && candidate.quenches) {
      return candidate;
    }
  }
  if (result.quenches) {
    return { ...(prevEquip || {}), quenches: result.quenches };
  }
  return null;
}

/**
 * 读取淬炼响应里的白玉余量。响应不含背包时返回 null，
 * handler 会按 QUENCH_JADE_COST 估算扣减，保证余额闸门不失效。
 */
export function readJadeFromResp(result) {
  const items = result?.role?.items;
  if (items == null) return null;
  const key = String(WHITE_JADE_ITEM_ID);
  if (Array.isArray(items)) {
    const row = items.find(
      (entry) => entry != null && String(entry.itemId ?? entry.id ?? "") === key,
    );
    if (!row) return null;
    return toFiniteNumber(row.quantity ?? row.num ?? row.count);
  }
  const entry = items[key] ?? items[WHITE_JADE_ITEM_ID];
  if (entry == null) return null;
  if (typeof entry === "number") return entry;
  if (typeof entry === "object") {
    return toFiniteNumber(entry.quantity ?? entry.num ?? entry.count);
  }
  return null;
}

/** UI 配置归一化 + 校验，handler 与单测共用 */
export function normalizeAutoRefineConfig(raw = {}) {
  const heroId = toPositiveInt(raw.heroId);
  const attrId = toPositiveInt(raw.attrId);
  const attrValue = toFiniteNumber(raw.attrValue);
  const frameDelay =
    raw.frameDelay == null || raw.frameDelay === ""
      ? DEFAULT_FRAME_DELAY_MS
      : toFiniteNumber(raw.frameDelay);

  if (heroId == null) return { ok: false, error: "请先选择武将" };
  if (attrId == null || !ATTR_MAP[attrId]) {
    return { ok: false, error: "请先选择目标属性" };
  }
  if (attrValue == null || attrValue <= 0) {
    return { ok: false, error: "请填写目标属性百分比（需大于 0）" };
  }
  if (frameDelay == null || frameDelay < 0) {
    return { ok: false, error: "帧间隔必须是大于等于 0 的数字" };
  }
  return {
    ok: true,
    error: "",
    heroId,
    attrId,
    attrValue,
    frameDelay: Math.min(frameDelay, MAX_FRAME_DELAY_MS),
  };
}

/**
 * 汇总一次批量执行结果，输出可直接进日志面板的文本。
 * row: { name, status: completed|skipped|failed, reason, quenchCount, parts: [{part,status,used,reason}] }
 */
export function summarizeAutoRefineResults(rows = []) {
  const completed = rows.filter((row) => row.status === "completed");
  const skipped = rows.filter((row) => row.status === "skipped");
  const failed = rows.filter((row) => row.status === "failed");
  const totalQuench = rows.reduce(
    (sum, row) => sum + (Number(row.quenchCount) || 0),
    0,
  );
  const unmet = [];
  for (const row of completed) {
    for (const part of row.parts || []) {
      if (part.status === "miss") {
        unmet.push(`${row.name} / ${PART_MAP[part.part] || part.part}`);
      }
    }
  }
  const lines = [
    `=== 自动洗练汇总：共 ${rows.length} 个角色，完成 ${completed.length}、跳过 ${skipped.length}、失败 ${failed.length}，累计淬炼 ${totalQuench} 次 ===`,
  ];
  for (const row of skipped) lines.push(`  [跳过] ${row.name}：${row.reason}`);
  for (const row of failed) lines.push(`  [失败] ${row.name}：${row.reason}`);
  if (unmet.length > 0) {
    lines.push(`  未达成目标属性的装备（${unmet.length}）：${unmet.join("、")}`);
  } else if (completed.length > 0) {
    lines.push("  所有已执行装备均命中目标属性或无未达成项");
  }
  return {
    text: lines.join("\n"),
    total: rows.length,
    completed: completed.length,
    skipped: skipped.length,
    failed: failed.length,
    totalQuench,
    unmet,
  };
}

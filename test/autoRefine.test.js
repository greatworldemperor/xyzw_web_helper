/**
 * 自动洗练（批量页「自动洗练」标签页）回归测试
 *
 * 覆盖：口径常量、纯函数判定、以及 handler 的真实执行路径
 * （账号串行 / 白玉门槛 / 无武将跳过 / 锁定装备跳过 / 命中即停 /
 *   4000 次预算硬闸门 / 余额闸门 / 无孔位数据防死循环）。
 * handler 用相对路径导入 quenchConstants.js，无需 "@/..." 别名钩子。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ATTR_MAP,
  PART_MAP,
  EQUIP_PARTS,
  WHITE_JADE_ITEM_ID,
  QUENCH_JADE_COST,
  MIN_JADE_TO_START,
  MAX_QUENCH_PER_ROLE,
  attrOptions,
  buildHeroOptions,
  getItemQuantity,
  hasLockedSlot,
  hasHighAttrSlot,
  hasTargetAttr,
  extractSeedFromConfirm,
  parseEquipFromQuenchResp,
  readJadeFromResp,
  normalizeAutoRefineConfig,
  summarizeAutoRefineResults,
} from "../src/utils/quenchConstants.js";

import { createTasksAutoRefine } from "../src/utils/batch/tasksAutoRefine.js";

/* ------------------------------------------------------------------ *
 * 常量与纯函数
 * ------------------------------------------------------------------ */

test("口径常量自洽：40 万 / 100 = 4000 次，且字典与洗练助手一致", () => {
  assert.equal(MIN_JADE_TO_START / QUENCH_JADE_COST, MAX_QUENCH_PER_ROLE);
  assert.equal(WHITE_JADE_ITEM_ID, 1022);
  assert.equal(Object.keys(ATTR_MAP).length, 21);
  assert.equal(Object.keys(PART_MAP).length, 4);
  assert.deepEqual(EQUIP_PARTS, [1, 2, 3, 4]);
  assert.equal(attrOptions.length, 21);
  assert.equal(attrOptions[0].label, "攻击");
  const heroOptions = buildHeroOptions({ 101: { name: "司马懿" } });
  assert.deepEqual(heroOptions, [{ label: "司马懿（101）", value: 101 }]);
});

test("normalizeAutoRefineConfig：阈值必须显式有效，null/0 一律拒绝", () => {
  assert.equal(normalizeAutoRefineConfig({}).ok, false);
  assert.equal(
    normalizeAutoRefineConfig({ heroId: 101, attrId: 1, attrValue: null }).ok,
    false,
  );
  assert.equal(
    normalizeAutoRefineConfig({ heroId: 101, attrId: 1, attrValue: 0 }).ok,
    false,
  );
  assert.equal(
    normalizeAutoRefineConfig({ heroId: 101, attrId: 99, attrValue: 50 }).ok,
    false,
  );
  assert.equal(
    normalizeAutoRefineConfig({
      heroId: 101,
      attrId: 1,
      attrValue: 50,
      frameDelay: -1,
    }).ok,
    false,
  );
  const ok = normalizeAutoRefineConfig({
    heroId: 101,
    attrId: 5,
    attrValue: 12.5,
    frameDelay: 999999,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.heroId, 101);
  assert.equal(ok.attrId, 5);
  assert.equal(ok.attrValue, 12.5);
  assert.equal(ok.frameDelay, 10000);
});

test("命中判定：attrId 相同且 attrNum >= 百分比；无效阈值绝不误命中", () => {
  const quenches = {
    0: { attrId: 1, attrNum: 49.9 },
    1: { attrId: 5, attrNum: 12.5 },
  };
  assert.equal(hasTargetAttr(quenches, 1, 50), false);
  assert.equal(hasTargetAttr(quenches, 1, 49.9), true);
  assert.equal(hasTargetAttr(quenches, 5, 12.5), true);
  assert.equal(hasTargetAttr(quenches, 5, 13), false);
  assert.equal(hasTargetAttr(quenches, 9, 1), false);
  // Number(null) === 0 红线：无效阈值不能让任何属性命中
  assert.equal(hasTargetAttr(quenches, 1, null), false);
  assert.equal(hasTargetAttr(quenches, 1, 0), false);
  assert.equal(hasTargetAttr(quenches, 1, ""), false);
  assert.equal(hasTargetAttr(null, 1, 1), false);
});

test("锁定孔位 / 高属性孔位判定", () => {
  assert.equal(
    hasLockedSlot({ 0: { attrId: 1, attrNum: 5, isLocked: true } }),
    true,
  );
  assert.equal(
    hasLockedSlot({ 0: { attrId: 1, attrNum: 5, locked: true } }),
    true,
  );
  assert.equal(
    hasLockedSlot({ 0: { attrId: 1, attrNum: 5, isLocked: false } }),
    false,
  );
  assert.equal(hasHighAttrSlot({ 0: { attrNum: 51, isLocked: false } }), true);
  assert.equal(hasHighAttrSlot({ 0: { attrNum: 51, isLocked: true } }), false);
  assert.equal(hasHighAttrSlot({ 0: { attrNum: 50, isLocked: false } }), false);
  assert.equal(hasHighAttrSlot({ 0: { attrNum: null } }), false);
});

test("背包数量 / 响应白玉余量：显式判空，0 是合法值", () => {
  assert.equal(getItemQuantity({ 1022: { quantity: 500000 } }, 1022), 500000);
  assert.equal(getItemQuantity({ 1022: 0 }, 1022), 0);
  assert.equal(getItemQuantity({}, 1022), 0);
  assert.equal(getItemQuantity(null, 1022), 0);
  assert.equal(
    getItemQuantity([{ itemId: 1022, quantity: 42 }], 1022),
    42,
  );
  assert.equal(readJadeFromResp({ role: { items: { 1022: { quantity: 0 } } } }), 0);
  assert.equal(readJadeFromResp({ quenches: {} }), null);
});

test("equipment_confirm 的 seed 三种格式 + 淬炼响应三种格式", () => {
  assert.equal(
    extractSeedFromConfirm(
      { role: { heroes: { 101: { equipment: { 2: { seed: 77 } } } } } },
      101,
      2,
    ),
    77,
  );
  assert.equal(extractSeedFromConfirm({ seed: 88 }, 101, 2), 88);
  assert.equal(
    extractSeedFromConfirm({ equipment: { seed: 99 } }, 101, 2),
    99,
  );
  assert.equal(extractSeedFromConfirm({}, 101, 2), 0);

  const quenches = { 0: { attrId: 1, attrNum: 3 } };
  assert.deepEqual(
    parseEquipFromQuenchResp({ equipment: { quenches } }, 101, 2).quenches,
    quenches,
  );
  assert.deepEqual(
    parseEquipFromQuenchResp(
      { role: { heroes: { 101: { equipment: { 2: { quenches } } } } } },
      101,
      2,
    ).quenches,
    quenches,
  );
  const prev = { level: 4000 };
  assert.deepEqual(
    parseEquipFromQuenchResp({ quenches }, 101, 2, prev),
    { level: 4000, quenches },
  );
  // 关键：响应无孔位数据时返回 null，不沿用旧数据（否则会死循环）
  assert.equal(parseEquipFromQuenchResp({}, 101, 2, { quenches }), null);
});

test("summarizeAutoRefineResults：跳过/失败/未达成清单", () => {
  const result = summarizeAutoRefineResults([
    { name: "A", status: "completed", quenchCount: 3, parts: [{ part: 1, status: "hit" }, { part: 2, status: "miss" }] },
    { name: "B", status: "skipped", reason: "白玉不足", quenchCount: 0, parts: [] },
    { name: "C", status: "failed", reason: "超时", quenchCount: 0, parts: [] },
  ]);
  assert.equal(result.total, 3);
  assert.equal(result.completed, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.totalQuench, 3);
  assert.deepEqual(result.unmet, ["A / 铠甲"]);
  assert.match(result.text, /自动洗练汇总/);
});

/* ------------------------------------------------------------------ *
 * handler：真实执行路径（不并发、跳过、命中、闸门）
 * ------------------------------------------------------------------ */

const ref = (value) => ({ value });

const makeSlot = (attrId, attrNum, extra = {}) => ({
  attrId,
  attrNum,
  isLocked: false,
  colorId: 1,
  ...extra,
});

const makeRoleInfo = ({
  jade = 500000,
  heroId = 101,
  equipment = null,
} = {}) => ({
  role: {
    items: { 1022: { quantity: jade }, 1023: { quantity: 0 } },
    heroes: {
      [String(heroId)]: {
        equipment:
          equipment ||
          Object.fromEntries(
            EQUIP_PARTS.map((part) => [
              String(part),
              {
                level: 4000,
                quenches: { 0: makeSlot(2, 1) },
              },
            ]),
          ),
      },
    },
  },
});

/**
 * @param {object} opts
 * @param {string[]} opts.tokenIds
 * @param {(tokenId:string)=>object} opts.roleInfo
 * @param {(ctx:{tokenId:string,part:number,index:number})=>object} opts.quenchResp
 */
const makeHarness = (opts = {}) => {
  const tokenIds = opts.tokenIds || ["t1"];
  const logs = [];
  const warnings = [];
  const events = [];
  const calls = [];
  const closed = [];
  let quenchIndex = 0;

  const tokenStore = {
    sendMessageWithPromise: async (tokenId, cmd, params) => {
      calls.push({ tokenId, cmd, params });
      if (cmd === "role_getroleinfo") {
        events.push(`role:${tokenId}`);
        return opts.roleInfo ? opts.roleInfo(tokenId) : makeRoleInfo();
      }
      if (cmd === "equipment_confirm") {
        return { seed: 123 };
      }
      if (cmd === "equipment_quench") {
        events.push(`quench:${tokenId}:${params.part}`);
        const index = quenchIndex;
        quenchIndex += 1;
        return opts.quenchResp
          ? opts.quenchResp({ tokenId, part: params.part, index })
          : { quenches: { 0: makeSlot(2, 1) } };
      }
      throw new Error(`未预期的命令 ${cmd}`);
    },
    closeWebSocketConnection: (tokenId) => {
      events.push(`close:${tokenId}`);
      closed.push(tokenId);
    },
  };

  const deps = {
    selectedTokens: ref(tokenIds),
    tokens: ref(tokenIds.map((id) => ({ id, name: `号${id}` }))),
    tokenStatus: ref({}),
    isRunning: ref(false),
    shouldStop: ref(false),
    ensureConnection: async (tokenId) => {
      events.push(`connect:${tokenId}`);
    },
    releaseConnectionSlot: () => events.push("release"),
    connectionQueue: { active: 0 },
    batchSettings: { maxActive: 2 },
    tokenStore,
    addLog: (entry) => logs.push(entry),
    message: {
      warning: (text) => warnings.push(text),
      success: () => {},
    },
    currentRunningTokenId: ref(null),
    autoRefineHeroId: ref(101),
    autoRefineAttrId: ref(1),
    autoRefineAttrValue: ref(50),
    autoRefineFrameDelay: ref(0),
  };

  const { autoRefine } = createTasksAutoRefine(deps);
  return {
    autoRefine,
    deps,
    logs,
    warnings,
    events,
    calls,
    closed,
    text: () => logs.map((entry) => entry.message).join("\n"),
    quenchCalls: () => calls.filter((call) => call.cmd === "equipment_quench"),
  };
};

test("配置未填完整时直接拒绝，不发任何协议命令", async () => {
  const h = makeHarness();
  h.deps.autoRefineAttrValue.value = null;
  await h.autoRefine();
  assert.equal(h.calls.length, 0);
  assert.match(h.warnings.join(" "), /百分比/);
  assert.equal(h.deps.isRunning.value, false);
});

test("白玉未超过 40 万 → 跳过角色，一次淬炼都不发", async () => {
  const h = makeHarness({
    roleInfo: () => makeRoleInfo({ jade: MIN_JADE_TO_START }),
  });
  await h.autoRefine();
  assert.equal(h.quenchCalls().length, 0);
  assert.match(h.text(), /未超过 400000/);
  assert.match(h.text(), /跳过/);
});

test("没有该武将 → 跳过角色", async () => {
  const h = makeHarness({
    roleInfo: () => ({
      role: { items: { 1022: { quantity: 500000 } }, heroes: {} },
    }),
  });
  await h.autoRefine();
  assert.equal(h.quenchCalls().length, 0);
  assert.match(h.text(), /无武将 101/);
});

test("存在锁定孔位的装备整件跳过，其余装备照常洗", async () => {
  const equipment = Object.fromEntries(
    EQUIP_PARTS.map((part) => [
      String(part),
      {
        level: 4000,
        quenches: {
          0: makeSlot(2, 1, { isLocked: part === 1 }),
        },
      },
    ]),
  );
  const h = makeHarness({
    roleInfo: () => makeRoleInfo({ equipment }),
    quenchResp: () => ({ quenches: { 0: makeSlot(1, 60) } }),
  });
  await h.autoRefine();
  const parts = new Set(h.quenchCalls().map((call) => call.params.part));
  assert.equal(parts.has(1), false, "武器有锁定孔位，不应洗");
  assert.equal(parts.has(2), true);
  assert.match(h.text(), /整件跳过（不解锁、不消耗彩玉）/);
});

test("命中即停：第 3 次洗出目标属性，剩余预算留给下一件装备", async () => {
  const h = makeHarness({
    quenchResp: ({ index }) => ({
      quenches: {
        0: makeSlot(index % 3 === 2 ? 1 : 2, index % 3 === 2 ? 60 : 1),
      },
    }),
  });
  await h.autoRefine();
  // 四件装备各 3 次命中
  assert.equal(h.quenchCalls().length, 12);
  assert.match(h.text(), /命中目标属性/);
  assert.match(h.text(), /累计淬炼 12 次/);
});

test("4000 次是角色总预算硬闸门，永不命中也不会突破", async () => {
  const h = makeHarness({
    quenchResp: () => ({ quenches: { 0: makeSlot(2, 1) } }),
  });
  await h.autoRefine();
  assert.equal(h.quenchCalls().length, MAX_QUENCH_PER_ROLE);
  assert.match(h.text(), /预算已耗尽/);
  assert.match(h.text(), /累计淬炼 4000 次/);
});

test("余额闸门：响应白玉降到不足单次消耗即停止", async () => {
  const h = makeHarness({
    quenchResp: ({ index }) => ({
      quenches: { 0: makeSlot(2, 1) },
      role: { items: { 1022: { quantity: 250 - (index + 1) * 100 } } },
    }),
  });
  await h.autoRefine();
  // 250 → 150 → 50，第三次循环开头 50 < 100 即停
  assert.equal(h.quenchCalls().length, 2);
  assert.match(h.text(), /不足单次消耗/);
});

test("连续 3 次响应无孔位数据即停，不空转", async () => {
  const h = makeHarness({ quenchResp: () => ({ foo: "bar" }) });
  await h.autoRefine();
  assert.equal(h.quenchCalls().length, 3);
  assert.match(h.text(), /停止以防空转/);
});

test("账号之间严格顺序执行：t1 全程结束（含关连接）后才连 t2", async () => {
  const h = makeHarness({
    tokenIds: ["t1", "t2"],
    quenchResp: () => ({ quenches: { 0: makeSlot(1, 60) } }),
  });
  await h.autoRefine();
  const events = h.events;
  const firstT2 = events.findIndex((event) => event.includes("t2"));
  const lastT1 = events.reduce(
    (acc, event, index) => (event.includes("t1") ? index : acc),
    -1,
  );
  assert.ok(firstT2 > lastT1, `t1 全部事件应在 t2 之前，实际：${events.join(" | ")}`);
  assert.ok(events.includes("close:t1"));
  assert.equal(h.closed.length, 2);
  assert.equal(h.deps.isRunning.value, false);
});

test("高属性未锁孔位会先发 equipment_confirm 取 seed 再淬炼", async () => {
  const equipment = Object.fromEntries(
    EQUIP_PARTS.map((part) => [
      String(part),
      { level: 4000, quenches: { 0: makeSlot(2, 80) } },
    ]),
  );
  const h = makeHarness({
    roleInfo: () => makeRoleInfo({ equipment }),
    quenchResp: () => ({ quenches: { 0: makeSlot(1, 60) } }),
  });
  await h.autoRefine();
  const confirms = h.calls.filter((call) => call.cmd === "equipment_confirm");
  assert.ok(confirms.length > 0);
  const quenchWithSeed = h.quenchCalls().find((call) => call.params.seed === 123);
  assert.ok(quenchWithSeed, "seed 应透传给 equipment_quench");
});

test("武器等级不足 4000 → 该装备跳过，其余三件照常", async () => {
  const equipment = Object.fromEntries(
    EQUIP_PARTS.map((part) => [
      String(part),
      { level: part === 1 ? 100 : 4000, quenches: { 0: makeSlot(2, 1) } },
    ]),
  );
  const h = makeHarness({
    roleInfo: () => makeRoleInfo({ equipment }),
    quenchResp: () => ({ quenches: { 0: makeSlot(1, 60) } }),
  });
  await h.autoRefine();
  const parts = new Set(h.quenchCalls().map((call) => call.params.part));
  assert.equal(parts.has(1), false);
  assert.equal(parts.size, 3);
  assert.match(h.text(), /武器等级不足 4000/);
});

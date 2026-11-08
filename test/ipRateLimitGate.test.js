import assert from "node:assert/strict";
import test from "node:test";

import {
  createIpRateLimitGate,
  getLoginStaggerMs,
  IP_GATE_DEFAULTS,
  ipRateLimitGate,
} from "../src/utils/batch/ipRateLimitGate.js";
import { runWithBoundedConcurrency } from "../src/utils/batch/flexibleTemplate.js";

// 假时钟：sleep 直接推进 clock，让 60s 冷却在单测里瞬间走完
const makeHarness = (overrides = {}) => {
  let clock = 1_000_000;
  const gate = createIpRateLimitGate({
    now: () => clock,
    sleep: async (ms) => {
      clock += Math.max(0, ms);
    },
    cooldownMs: 60_000,
    staggerMs: 400,
    ...overrides,
  });
  return {
    gate,
    advance: (ms) => {
      clock += ms;
    },
    get clock() {
      return clock;
    },
  };
};

test("trip 后全局关闸，waitForOpen 等到冷却结束才放行", async () => {
  const h = makeHarness();
  assert.equal(h.gate.trip("200350"), true);
  assert.equal(h.gate.isOpen(), false);
  assert.equal(h.gate.getState().remainMs, 60_000);

  const ok = await h.gate.waitForOpen();
  assert.equal(ok, true);
  assert.equal(h.gate.isOpen(), true);
  assert.equal(h.clock, 1_060_000, "冷却到点才开闸，不提前放行");
});

test("冷却期内重复 trip 不延长截止时间（避免持续撞限流无限推迟）", () => {
  const h = makeHarness();
  h.gate.trip("200350");
  const firstOpenAt = h.gate.getState().openAt;

  h.advance(10_000);
  assert.equal(h.gate.trip("400340"), false);
  assert.equal(h.gate.getState().openAt, firstOpenAt);
  assert.equal(h.gate.getState().tripCount, 1);
});

test("冷却自然结束后再撞，视为新一波并重新计时", () => {
  const h = makeHarness();
  h.gate.trip("200350");
  h.advance(60_000);
  assert.equal(h.gate.isOpen(), true);
  assert.equal(h.gate.trip("200350"), true);
  assert.equal(h.gate.getState().remainMs, 60_000);
  assert.equal(h.gate.getState().tripCount, 2);
});

test("resume 立即开闸；reset 清空状态", () => {
  const h = makeHarness();
  h.gate.trip("200350");
  assert.equal(h.gate.isOpen(), false);

  assert.equal(h.gate.resume(), true);
  assert.equal(h.gate.isOpen(), true);
  assert.equal(h.gate.getState().remainMs, 0);

  h.gate.trip("200350");
  h.gate.reset();
  assert.equal(h.gate.isOpen(), true);
  assert.equal(h.gate.getState().tripCount, 0);
  assert.equal(h.gate.getState().lastReason, "");
});

test("waitForOpen 遇到 shouldStop 返回 false", async () => {
  const h = makeHarness();
  h.gate.trip("200350");
  const ok = await h.gate.waitForOpen(() => true);
  assert.equal(ok, false);
  assert.equal(h.gate.isOpen(), false, "停止不等于开闸");
});

test("nextSlot 把并发放行时刻全局错峰", async () => {
  const h = makeHarness();
  const targets = await Promise.all([
    h.gate.nextSlot(),
    h.gate.nextSlot(),
    h.gate.nextSlot(),
  ]);

  assert.equal(targets.length, 3);
  assert.ok(targets[1] - targets[0] >= 400);
  assert.ok(targets[2] - targets[1] >= 400);
});

test("setStaggerMs 运行时调参立即生效，并夹紧 50~5000", async () => {
  const h = makeHarness();
  assert.equal(h.gate.setStaggerMs(800), 800);
  assert.equal(h.gate.getState().staggerMs, 800);

  const targets = await Promise.all([
    h.gate.nextSlot(),
    h.gate.nextSlot(),
  ]);
  assert.ok(targets[1] - targets[0] >= 800, "新间隔立刻用于下一次放行");

  assert.equal(h.gate.setStaggerMs(1), 50);
  assert.equal(h.gate.setStaggerMs(999999), 5000);
  assert.equal(h.gate.setStaggerMs("abc"), 400);
});

test("nextSlot 的 staggerMs 可注入为 0（禁用错峰）", async () => {
  const h = makeHarness({ staggerMs: 0 });
  const targets = await Promise.all([
    h.gate.nextSlot(),
    h.gate.nextSlot(),
  ]);
  assert.equal(targets[0], targets[1]);
});

test("冷却默认取「限流重试间隔」配置", () => {
  const store = new Map([["rateLimitRetrySec", "10"]]);
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
  };
  try {
    let clock = 0;
    const gate = createIpRateLimitGate({
      now: () => clock,
      sleep: async () => {},
    });
    gate.trip("200350");
    assert.equal(gate.getState().remainMs, 10_000);
  } finally {
    delete globalThis.localStorage;
  }
});

test("getLoginStaggerMs 默认 400，可被 localStorage 覆盖并夹紧 50~5000", () => {
  assert.equal(IP_GATE_DEFAULTS.loginStaggerMs, 400);
  assert.equal(getLoginStaggerMs(), 400);

  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
  };
  try {
    store.set("ipGateLoginStaggerMs", "800");
    assert.equal(getLoginStaggerMs(), 800);
    store.set("ipGateLoginStaggerMs", "1");
    assert.equal(getLoginStaggerMs(), 50);
    store.set("ipGateLoginStaggerMs", "999999");
    assert.equal(getLoginStaggerMs(), 5000);
    store.set("ipGateLoginStaggerMs", "abc");
    assert.equal(getLoginStaggerMs(), 400);
  } finally {
    delete globalThis.localStorage;
  }
});

test("导出的是全局唯一实例（tokenStore 与调度器共用同一开关）", () => {
  assert.equal(typeof ipRateLimitGate.trip, "function");
  assert.equal(typeof ipRateLimitGate.waitForOpen, "function");
  assert.equal(typeof ipRateLimitGate.nextSlot, "function");
  ipRateLimitGate.reset();
  assert.equal(ipRateLimitGate.isOpen(), true);
});

// ===== 闸门 × 有界并发：端到端 =====

test("IP 关闸时所有 worker 一起停，开闸后仍能跑完全部账号", async () => {
  let clock = 0;
  const gate = createIpRateLimitGate({
    now: () => clock,
    sleep: async (ms) => {
      clock += Math.max(0, ms);
    },
    cooldownMs: 1000,
    staggerMs: 100,
  });
  gate.trip("200350");

  const seen = [];
  await runWithBoundedConcurrency(
    ["a", "b", "c"],
    3,
    async (item) => {
      seen.push(item);
    },
    {
      beforeNext: async () => {
        const open = await gate.waitForOpen();
        if (!open) return false;
        await gate.nextSlot();
        return true;
      },
    },
  );

  assert.deepEqual([...seen].sort(), ["a", "b", "c"]);
  assert.equal(gate.isOpen(), true);
  assert.ok(clock >= 1000, "确实等满了冷却，没有绕过闸门");
});

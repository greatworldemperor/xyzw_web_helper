/**
 * 盐场连接前 Token 强刷器回归测试（2026-12-08 master 指令：探测盐场改为
 * 和批量任务一样的模式，先刷新 token 再操作）
 *
 * 根因锚点：旧链路 connectionManager.ensureConnection → tokenStore.ensureTokenAvailable
 * 被 shouldRefreshTokenOnDemand 挡住 —— token 字段「有值」（哪怕早已过期）就跳过刷新
 * ⇒ 盐场探测每个 role 拿旧 token 建连必失败，白吃 15s 握手超时 + 2s 重连。
 * 本模块对齐批量页模式：attemptTokenRefreshWithResult 强刷（不看字段值）
 * + 60s 窗口复用 + 同 token 并发去重 + 手动导入（无刷新来源）不强刷。
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createSaltfieldTokenRefresher,
  SALTFIELD_TOKEN_REUSE_WINDOW_MS,
} from "../src/utils/saltfieldTokenRefresh.js";

/** 造一个 BIN 来源的 token（有可换取来源，字段值是「早已过期的旧串」） */
const binToken = (id = "t1", overrides = {}) => ({
  id,
  token: "stale-token-value-0001",
  importMethod: "bin",
  serverId: 9740,
  roleId: 111,
  ...overrides,
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("bin 来源 + 强刷成功：调用 attemptTokenRefreshWithResult 且带 ignoreCooldown", async () => {
  const calls = [];
  const store = {
    gameTokens: [binToken("t1")],
    attemptTokenRefreshWithResult: async (...args) => {
      calls.push(args);
      return { success: true, retryable: false, reason: "" };
    },
  };
  const logs = [];
  const refresher = createSaltfieldTokenRefresher({
    tokenStore: store,
    addLog: (l) => logs.push(l),
  });

  const refreshed = await refresher.refreshTokenBeforeConnection("t1");
  assert.equal(refreshed, true, "应返回 true = 本次真的刷了新 token");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "t1");
  assert.equal(calls[0][1], false, "forceReconnect 应为 false");
  assert.deepEqual(calls[0][2], { ignoreCooldown: true }, "必须绕过 10s 冷却（批量页同款）");
  assert.ok(logs.some((l) => /强刷/.test(l.message)), "应有强刷日志");
});

test("60s 窗口内复用：第二次调用不再发起刷新", async () => {
  let attempts = 0;
  const store = {
    gameTokens: [binToken("t1")],
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });

  const first = await refresher.refreshTokenBeforeConnection("t1");
  const second = await refresher.refreshTokenBeforeConnection("t1");
  assert.equal(first, true);
  assert.equal(second, false, "窗口内应复用（返回 false）");
  assert.equal(attempts, 1, "60s 窗口内只刷一次");
  assert.equal(SALTFIELD_TOKEN_REUSE_WINDOW_MS, 60 * 1000, "与批量页口径一致");
});

test("无刷新来源（手动导入）不强刷：维持旧行为直接建连", async () => {
  let attempts = 0;
  const store = {
    gameTokens: [binToken("m1", { importMethod: "manual", sourceUrl: null })],
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });

  const refreshed = await refresher.refreshTokenBeforeConnection("m1");
  assert.equal(refreshed, false, "无来源 token 不强刷");
  assert.equal(attempts, 0, "不应调用刷新接口");
});

test("url 来源（有 sourceUrl）也要强刷", async () => {
  let attempts = 0;
  const store = {
    gameTokens: [binToken("u1", { importMethod: "url", sourceUrl: "http://x/api" })],
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });
  const refreshed = await refresher.refreshTokenBeforeConnection("u1");
  assert.equal(refreshed, true);
  assert.equal(attempts, 1);
});

test("强刷失败（判死类）抛错，错误消息带 reason", async () => {
  const store = {
    gameTokens: [binToken("t1")],
    attemptTokenRefreshWithResult: async () => ({
      success: false,
      retryable: false,
      reason: "限流重试已超过 15 分钟",
    }),
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });

  await assert.rejects(
    () => refresher.refreshTokenBeforeConnection("t1"),
    /失败: 限流重试已超过 15 分钟/,
  );
});

test("同 token 并发去重：两个并发调用只刷一次", async () => {
  let attempts = 0;
  const store = {
    gameTokens: [binToken("t1")],
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      await sleep(30); // 模拟网络往返
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });

  const [a, b] = await Promise.all([
    refresher.refreshTokenBeforeConnection("t1"),
    refresher.refreshTokenBeforeConnection("t1"),
  ]);
  assert.equal(attempts, 1, "并发请求应合并为一次刷新");
  assert.equal(a, true);
  assert.equal(b, true, "等待者也应得到 true（刷过了）");
});

test("手动停止时拒绝刷新并抛错（归 stopped 分类）", async () => {
  const store = {
    gameTokens: [binToken("t1")],
    attemptTokenRefreshWithResult: async () => ({ success: true, retryable: false, reason: "" }),
  };
  const refresher = createSaltfieldTokenRefresher({
    tokenStore: store,
    isStopped: () => true,
  });

  await assert.rejects(
    () => refresher.refreshTokenBeforeConnection("t1"),
    /已手动停止/,
  );
});

test("token 不存在：返回 false 不抛错（交给 ensureConnection 报 Token not found）", async () => {
  let attempts = 0;
  const store = {
    gameTokens: [],
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });
  const refreshed = await refresher.refreshTokenBeforeConnection("ghost");
  assert.equal(refreshed, false);
  assert.equal(attempts, 0);
});

test("gameTokens 为 ref 包装（Pinia 风格）也能取到 token", async () => {
  let attempts = 0;
  const store = {
    gameTokens: { value: [binToken("t1")] },
    attemptTokenRefreshWithResult: async () => {
      attempts++;
      return { success: true, retryable: false, reason: "" };
    },
  };
  const refresher = createSaltfieldTokenRefresher({ tokenStore: store });
  const refreshed = await refresher.refreshTokenBeforeConnection("t1");
  assert.equal(refreshed, true);
  assert.equal(attempts, 1);
});

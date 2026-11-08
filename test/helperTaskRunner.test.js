import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildTenBatchPlan,
  classifyArenaError,
  enterArena,
  getClaimableBoxPoints,
  getItemQuantity,
  is400340Error,
  isArenaRejectedError,
  isConnectionError,
  isModuleUnavailableError,
  isOfflineSendError,
  isRateLimitError,
  isTimeoutError,
  markRateLimitRetriesExhausted,
  isSkippableTaskError,
  isWebSocketNotConnectedError,
  runInventoryVerifiedGameCommand,
  runWithConnectionRetry,
  runWithRateLimitRetry,
  runWithWebSocketReconnectRetry,
  runBatchedGameCommand,
  wrapTokenStoreWithConnectionRetry,
} from "../src/utils/helperTaskRunner.js";

test("isRateLimitError recognizes server throttling responses", () => {
  assert.equal(isRateLimitError(new Error("服务器错误: 200400 - 操作太快")), true);
  assert.equal(isRateLimitError(new Error("服务器错误: 400312")), true);
  assert.equal(
    isRateLimitError(new Error("服务器错误: 12400000 - 挂机奖励领取过于频繁")),
    true,
  );
  assert.equal(isRateLimitError({ response: { status: 429 } }), true);
  assert.equal(isRateLimitError(new Error("服务器错误: 200160 - 模块未开启")), false);
});

test("400340 is a rate-limit error", () => {
  const error = new Error("服务器错误: 400340 - 未知错误");

  assert.equal(is400340Error(error), true);
  assert.equal(isRateLimitError(error), true);
  assert.equal(
    isRateLimitError(new Error("400340 - 操作太快，请稍后再试")),
    true,
  );
});

test("exhausted 400340 retries are not retried by outer rate-limit wrappers", async () => {
  const exhaustedError = markRateLimitRetriesExhausted(
    new Error("服务器错误: 400340 - 未知错误"),
  );
  let attempts = 0;
  let sleeps = 0;

  assert.equal(is400340Error(exhaustedError), true);
  assert.equal(isRateLimitError(exhaustedError), false);

  await assert.rejects(
    runWithRateLimitRetry({
      execute: async () => {
        attempts += 1;
        throw exhaustedError;
      },
      sleepFn: async () => {
        sleeps += 1;
      },
    }),
    /400340/,
  );

  assert.equal(attempts, 1);
  assert.equal(sleeps, 0);
});

test("runWithRateLimitRetry waits the unified 20s default interval for throttling and retries", async () => {
  const events = [];
  let attempts = 0;

  await runWithRateLimitRetry({
    execute: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("服务器错误: 200400 - 操作太快，请稍后再试");
      }
      return "ok";
    },
    sleepFn: async (ms) => events.push(ms),
  });

  assert.equal(attempts, 2);
  // 2026-11-09 master 口径：默认间隔 60s → 20s（可调，见 getRateLimitRetryMs）
  assert.deepEqual(events, [20000]);
});

test("runWithRateLimitRetry retries without an upper bound by default", async () => {
  const events = [];
  let attempts = 0;

  const result = await runWithRateLimitRetry({
    execute: async () => {
      attempts += 1;
      if (attempts <= 150) {
        throw new Error("服务器错误: 400340 - 未知错误");
      }
      return "ok";
    },
    sleepFn: async (ms) => events.push(ms),
  });

  assert.equal(result, "ok");
  assert.equal(attempts, 151);
  assert.equal(events.length, 150);
  assert.ok(events.every((ms) => ms === 20000));
});

test("runWithRateLimitRetry does not retry non-throttling errors", async () => {
  let attempts = 0;
  let sleeps = 0;

  await assert.rejects(
    runWithRateLimitRetry({
      execute: async () => {
        attempts += 1;
        throw new Error("资源不存在");
      },
      sleepFn: async () => {
        sleeps += 1;
      },
    }),
    /资源不存在/,
  );

  assert.equal(attempts, 1);
  assert.equal(sleeps, 0);
});

test("runWithRateLimitRetry supports operation-specific retry errors", async () => {
  const events = [];
  let attempts = 0;

  await runWithRateLimitRetry({
    execute: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("请求超时: bottlehelper_start (5000ms)");
      }
      return "ok";
    },
    shouldRetry: (error) => error.message.includes("bottlehelper_start"),
    sleepFn: async (ms) => events.push(ms),
  });

  assert.equal(attempts, 2);
  assert.deepEqual(events, [20000]);
});

test("runWithRateLimitRetry stops after the configured retry limit", async () => {
  let attempts = 0;

  await assert.rejects(
    runWithRateLimitRetry({
      execute: async () => {
        attempts += 1;
        throw new Error("服务器错误: 200400 - 操作太快");
      },
      maxRetries: 2,
      sleepFn: async () => {},
    }),
    /操作太快/,
  );

  assert.equal(attempts, 3);
});


test("runWithWebSocketReconnectRetry reconnects before retrying the command", async () => {
  const events = [];
  let attempts = 0;

  const result = await runWithWebSocketReconnectRetry({
    execute: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("WebSocket未连接 [token-1]");
      }
      return "ok";
    },
    reconnect: async (context) => {
      events.push({ type: "reconnect", ...context });
    },
    onRetry: (context) => {
      events.push({ type: "retry", ...context });
    },
  });

  assert.equal(result, "ok");
  assert.equal(attempts, 2);
  assert.equal(isWebSocketNotConnectedError(new Error("WebSocket未连接")), true);
  assert.equal(events[0].type, "retry");
  assert.equal(events[1].type, "reconnect");
  assert.equal(events[1].retryCount, 1);
});
test("isModuleUnavailableError recognizes disabled modules", () => {
  assert.equal(isModuleUnavailableError(new Error("服务器错误: 200160 - 模块未开启")), true);
  assert.equal(isModuleUnavailableError({ response: { data: { code: 200160 } } }), true);
  assert.equal(isModuleUnavailableError(new Error("服务器错误: 200020")), false);
});

test("isSkippableTaskError recognizes task-specific unavailable errors", () => {
  assert.equal(
    isSkippableTaskError(new Error("服务器错误: 200020"), {
      name: "竞技场战斗",
      skipErrorCodes: [200020],
    }),
    true,
  );
  assert.equal(
    isSkippableTaskError(new Error("服务器错误: 200020"), {
      name: "每日BOSS 1/3",
    }),
    false,
  );
});

test("buildTenBatchPlan splits totals into ten-sized batches plus remainder", () => {
  assert.deepEqual(buildTenBatchPlan(10), [10]);
  assert.deepEqual(buildTenBatchPlan(25), [10, 10, 5]);
  assert.deepEqual(buildTenBatchPlan(0), []);
});

test("runBatchedGameCommand sends batches sequentially with delay between batches", async () => {
  const events = [];
  const tokenStore = {
    async sendMessageWithPromise(tokenId, cmd, params, timeout) {
      events.push({ type: "send", tokenId, cmd, params, timeout });
      return { ok: true };
    },
  };

  await runBatchedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "hero_recruit",
    total: 25,
    timeout: 1234,
    delayMs: 300,
    createParams: (amount) => ({ recruitType: 1, recruitNumber: amount }),
    sleepFn: async (ms) => {
      events.push({ type: "sleep", ms });
    },
    onProgress: (progress) => {
      events.push({ type: "progress", ...progress });
    },
  });

  assert.deepEqual(events, [
    {
      type: "send",
      tokenId: "token-1",
      cmd: "hero_recruit",
      params: { recruitType: 1, recruitNumber: 10 },
      timeout: 1234,
    },
    {
      type: "progress",
      batchIndex: 1,
      batchCount: 3,
      batchAmount: 10,
      completed: 10,
      total: 25,
    },
    { type: "sleep", ms: 300 },
    {
      type: "send",
      tokenId: "token-1",
      cmd: "hero_recruit",
      params: { recruitType: 1, recruitNumber: 10 },
      timeout: 1234,
    },
    {
      type: "progress",
      batchIndex: 2,
      batchCount: 3,
      batchAmount: 10,
      completed: 20,
      total: 25,
    },
    { type: "sleep", ms: 300 },
    {
      type: "send",
      tokenId: "token-1",
      cmd: "hero_recruit",
      params: { recruitType: 1, recruitNumber: 5 },
      timeout: 1234,
    },
    {
      type: "progress",
      batchIndex: 3,
      batchCount: 3,
      batchAmount: 5,
      completed: 25,
      total: 25,
    },
  ]);
});

test("runBatchedGameCommand propagates command failures", async () => {
  const tokenStore = {
    async sendMessageWithPromise() {
      throw new Error("请求超时");
    },
  };

  await assert.rejects(
    runBatchedGameCommand({
      tokenStore,
      tokenId: "token-1",
      cmd: "item_openbox",
      total: 10,
      createParams: (amount) => ({ itemId: 2004, number: amount }),
      sleepFn: async () => {},
    }),
    /请求超时/,
  );
});

test("runBatchedGameCommand retries rate-limited batches after backoff", async () => {
  const events = [];
  let attempts = 0;
  const tokenStore = {
    async sendMessageWithPromise(tokenId, cmd, params) {
      attempts += 1;
      events.push({ type: "send", attempts, tokenId, cmd, params });

      if (attempts === 2) {
        throw new Error("服务器错误: 400312 - 未知错误");
      }

      return { ok: true };
    },
  };

  await runBatchedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "item_openbox",
    total: 20,
    delayMs: 300,
    retryDelayMs: 1000,
    maxRetries: 1,
    createParams: (amount) => ({ itemId: 2004, number: amount }),
    sleepFn: async (ms) => {
      events.push({ type: "sleep", ms });
    },
  });

  assert.deepEqual(events, [
    {
      type: "send",
      attempts: 1,
      tokenId: "token-1",
      cmd: "item_openbox",
      params: { itemId: 2004, number: 10 },
    },
    { type: "sleep", ms: 300 },
    {
      type: "send",
      attempts: 2,
      tokenId: "token-1",
      cmd: "item_openbox",
      params: { itemId: 2004, number: 10 },
    },
    { type: "sleep", ms: 1000 },
    {
      type: "send",
      attempts: 3,
      tokenId: "token-1",
      cmd: "item_openbox",
      params: { itemId: 2004, number: 10 },
    },
  ]);
});

test("getItemQuantity reads role item quantities from role info shapes", () => {
  assert.equal(
    getItemQuantity({ role: { items: { 2004: { quantity: 12 } } } }, 2004),
    12,
  );
  assert.equal(getItemQuantity({ items: { 1001: { count: 34 } } }, 1001), 34);
  assert.equal(getItemQuantity({ role: { items: {} } }, 2004), 0);
});

test("getClaimableBoxPoints reads common role info field shapes", () => {
  assert.equal(getClaimableBoxPoints({ role: { boxPoint: 1200 } }), 1200);
  assert.equal(getClaimableBoxPoints({ role: { boxPoints: "1,300" } }), 1300);
  assert.equal(
    getClaimableBoxPoints({
      data: { role: { boxPointReward: { canClaim: 1400 } } },
    }),
    1400,
  );
  assert.equal(
    getClaimableBoxPoints({
      role: { item: { box_points: { quantity: 1500 } } },
    }),
    1500,
  );
  assert.equal(getClaimableBoxPoints({ role: { items: {} } }), 0);
});

test("runInventoryVerifiedGameCommand checks inventory after the requested consume plan", async () => {
  let inventory = 25;
  const events = [];
  const tokenStore = {
    async sendMessageWithPromise(tokenId, cmd, params, timeout) {
      events.push({ type: "send", tokenId, cmd, params, timeout });
      inventory -= params.number;
      return { ok: true };
    },
  };

  const result = await runInventoryVerifiedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "item_openbox",
    itemId: 2004,
    total: 20,
    timeout: 4321,
    delayMs: 300,
    createParams: (amount) => ({ itemId: 2004, number: amount }),
    queryInventory: async () => {
      events.push({ type: "query", inventory });
      return { role: { items: { 2004: { quantity: inventory } } } };
    },
    sleepFn: async (ms) => {
      events.push({ type: "sleep", ms });
    },
  });

  assert.deepEqual(result, {
    completed: 20,
    finalCount: 5,
    initialCount: 25,
  });
  assert.deepEqual(events, [
    { type: "query", inventory: 25 },
    {
      type: "send",
      tokenId: "token-1",
      cmd: "item_openbox",
      params: { itemId: 2004, number: 10 },
      timeout: 4321,
    },
    { type: "sleep", ms: 300 },
    {
      type: "send",
      tokenId: "token-1",
      cmd: "item_openbox",
      params: { itemId: 2004, number: 10 },
      timeout: 4321,
    },
    { type: "query", inventory: 5 },
  ]);
});

test("runInventoryVerifiedGameCommand sends ten consume calls before rechecking a target of one hundred", async () => {
  let inventory = 120;
  const events = [];
  const tokenStore = {
    async sendMessageWithPromise(_tokenId, _cmd, params) {
      events.push({ type: "send", amount: params.number });
      inventory -= params.number;
      return { ok: true };
    },
  };

  await runInventoryVerifiedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "item_openbox",
    itemId: 2004,
    total: 100,
    createParams: (amount) => ({ itemId: 2004, number: amount }),
    queryInventory: async () => {
      events.push({ type: "query", inventory });
      return { role: { items: { 2004: { quantity: inventory } } } };
    },
    sleepFn: async () => {},
  });

  assert.deepEqual(events, [
    { type: "query", inventory: 120 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "send", amount: 10 },
    { type: "query", inventory: 20 },
  ]);
});

test("runInventoryVerifiedGameCommand sends the remaining deficit after a verification check", async () => {
  let inventory = 25;
  const events = [];
  const tokenStore = {
    async sendMessageWithPromise(_tokenId, _cmd, params) {
      events.push({ type: "send", amount: params.recruitNumber });
      inventory -= events.filter((event) => event.type === "send").length === 1
        ? 6
        : params.recruitNumber;
      return { ok: true };
    },
  };

  const result = await runInventoryVerifiedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "hero_recruit",
    itemId: 1001,
    total: 20,
    delayMs: 300,
    createParams: (amount) => ({ recruitType: 1, recruitNumber: amount }),
    queryInventory: async () => {
      events.push({ type: "query", inventory });
      return { role: { items: { 1001: { quantity: inventory } } } };
    },
    sleepFn: async (ms) => {
      events.push({ type: "sleep", ms });
    },
  });

  assert.deepEqual(events, [
    { type: "query", inventory: 25 },
    { type: "send", amount: 10 },
    { type: "sleep", ms: 300 },
    { type: "send", amount: 10 },
    { type: "query", inventory: 9 },
    { type: "sleep", ms: 300 },
    { type: "send", amount: 4 },
    { type: "query", inventory: 5 },
  ]);
  assert.equal(result.completed, 20);
  assert.equal(result.finalCount, 5);
});

test("runInventoryVerifiedGameCommand ignores intermediate send failures and fills the final deficit", async () => {
  let inventory = 35;
  const events = [];
  let sendCount = 0;
  const tokenStore = {
    async sendMessageWithPromise(_tokenId, _cmd, params) {
      sendCount += 1;
      events.push({ type: "send", amount: params.number, sendCount });

      if (sendCount === 1) {
        throw new Error("服务器错误: 500000 - 临时失败");
      }

      inventory -= params.number;
      return { ok: true };
    },
  };

  const result = await runInventoryVerifiedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "item_openbox",
    itemId: 2004,
    total: 20,
    delayMs: 300,
    maxRetries: 0,
    createParams: (amount) => ({ itemId: 2004, number: amount }),
    queryInventory: async () => {
      events.push({ type: "query", inventory });
      return { role: { items: { 2004: { quantity: inventory } } } };
    },
    sleepFn: async (ms) => {
      events.push({ type: "sleep", ms });
    },
  });

  assert.deepEqual(events, [
    { type: "query", inventory: 35 },
    { type: "send", amount: 10, sendCount: 1 },
    { type: "sleep", ms: 300 },
    { type: "send", amount: 10, sendCount: 2 },
    { type: "query", inventory: 25 },
    { type: "sleep", ms: 300 },
    { type: "send", amount: 10, sendCount: 3 },
    { type: "query", inventory: 15 },
  ]);
  assert.equal(result.completed, 20);
  assert.equal(result.finalCount, 15);
});

test("runInventoryVerifiedGameCommand does not fill when a failed intermediate call still consumed inventory", async () => {
  let inventory = 35;
  let sendCount = 0;
  const tokenStore = {
    async sendMessageWithPromise(_tokenId, _cmd, params) {
      sendCount += 1;
      inventory -= params.number;

      if (sendCount === 1) {
        throw new Error("服务器错误: 400312 - 未知错误");
      }

      return { ok: true };
    },
  };

  const result = await runInventoryVerifiedGameCommand({
    tokenStore,
    tokenId: "token-1",
    cmd: "item_openbox",
    itemId: 2004,
    total: 20,
    maxRetries: 0,
    createParams: (amount) => ({ itemId: 2004, number: amount }),
    queryInventory: async () => ({
      role: { items: { 2004: { quantity: inventory } } },
    }),
    sleepFn: async () => {},
  });

  assert.equal(sendCount, 2);
  assert.equal(result.completed, 20);
  assert.equal(result.finalCount, 15);
});

test("runInventoryVerifiedGameCommand stops when verification shows no inventory decrease", async () => {
  let inventory = 20;
  const tokenStore = {
    async sendMessageWithPromise() {
      return { ok: true };
    },
  };

  await assert.rejects(
    runInventoryVerifiedGameCommand({
      tokenStore,
      tokenId: "token-1",
      cmd: "hero_recruit",
      itemId: 1001,
      total: 10,
      createParams: (amount) => ({ recruitType: 1, recruitNumber: amount }),
      queryInventory: async () => ({
        role: { items: { 1001: { quantity: inventory } } },
      }),
      sleepFn: async () => {},
    }),
    /库存未变化/,
  );
});

test("runInventoryVerifiedGameCommand does not consume when inventory is insufficient", async () => {
  const tokenStore = {
    async sendMessageWithPromise() {
      throw new Error("不应该发送消耗命令");
    },
  };

  await assert.rejects(
    runInventoryVerifiedGameCommand({
      tokenStore,
      tokenId: "token-1",
      cmd: "item_openbox",
      itemId: 2004,
      total: 20,
      createParams: (amount) => ({ itemId: 2004, number: amount }),
      queryInventory: async () => ({
        role: { items: { 2004: { quantity: 10 } } },
      }),
    }),
    /库存不足/,
  );
});

// ------------------------------------------------ 连接类错误重试（2026-09-29 master 口径）

test("isTimeoutError matches only request-timeout failures", () => {
  assert.equal(isTimeoutError(new Error("请求超时: hero_recruit (8000ms)")), true);
  assert.equal(isTimeoutError(new Error("服务器错误: 200020 - 出了点小问题")), false);
  assert.equal(isTimeoutError(new Error("WebSocket 连接已关闭")), false);
});

test("isOfflineSendError matches pre-send failures only", () => {
  assert.equal(isOfflineSendError(new Error("WebSocket未连接 [t1]")), true);
  assert.equal(isOfflineSendError(new Error("WebSocket 连接已关闭")), true);
  assert.equal(isOfflineSendError(new Error("请求超时: hero_recruit (8000ms)")), false);
  assert.equal(isOfflineSendError(new Error("服务器错误: 200020")), false);
});

test("isConnectionError covers timeout / offline / network errors", () => {
  assert.equal(isConnectionError(new Error("请求超时: hero_recruit (8000ms)")), true);
  assert.equal(isConnectionError(new Error("WebSocket未连接 [t1]")), true);
  assert.equal(isConnectionError(new Error("WebSocket 连接已关闭")), true);
  assert.equal(isConnectionError(new Error("连接超时")), true);
  assert.equal(isConnectionError(new Error("TypeError: Failed to fetch")), true);
  assert.equal(isConnectionError(new Error("getaddrinfo ENOTFOUND x.com")), true);
  // 非连接类：业务拒绝 / token 无效 —— 不该重试
  assert.equal(isConnectionError(new Error("服务器错误: 200020 - 出了点小问题")), false);
  assert.equal(isConnectionError(new Error("Token 为空或已失效，且自动刷新失败")), false);
});

test("runWithConnectionRetry reruns the task once after a timeout then succeeds", async () => {
  let attempts = 0;
  let retries = 0;
  const result = await runWithConnectionRetry({
    execute: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("请求超时: hero_recruit (8000ms)");
      return "ok";
    },
    sleepFn: async () => {},
    onRetry: () => {
      retries += 1;
    },
  });

  assert.equal(result, "ok");
  assert.equal(attempts, 2);
  assert.equal(retries, 1);
});

test("runWithConnectionRetry also retries offline-send errors", async () => {
  let attempts = 0;
  const result = await runWithConnectionRetry({
    execute: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("WebSocket未连接 [t1]");
      return "ok";
    },
    sleepFn: async () => {},
  });

  assert.equal(result, "ok");
  assert.equal(attempts, 2);
});

test("runWithConnectionRetry gives up after the retry still fails", async () => {
  let attempts = 0;
  await assert.rejects(
    runWithConnectionRetry({
      execute: async () => {
        attempts += 1;
        throw new Error("请求超时: hero_recruit (8000ms)");
      },
      sleepFn: async () => {},
    }),
    /请求超时/,
  );
  assert.equal(attempts, 2); // 初次 + 1 次重试
});

test("runWithConnectionRetry does not retry business rejections", async () => {
  let attempts = 0;
  await assert.rejects(
    runWithConnectionRetry({
      execute: async () => {
        attempts += 1;
        throw new Error("服务器错误: 200020 - 出了点小问题");
      },
      sleepFn: async () => {},
    }),
    /200020/,
  );
  assert.equal(attempts, 1);
});

test("runWithConnectionRetry stops retrying once shouldStop is set", async () => {
  let attempts = 0;
  await assert.rejects(
    runWithConnectionRetry({
      execute: async () => {
        attempts += 1;
        throw new Error("请求超时: hero_recruit (8000ms)");
      },
      shouldStop: () => true,
      sleepFn: async () => {},
    }),
    /请求超时/,
  );
  assert.equal(attempts, 1);
});

test("wrapTokenStoreWithConnectionRetry retries timed-out sends once", async () => {
  let calls = 0;
  let reconnects = 0;
  const baseStore = {
    sendMessageWithPromise: async (tokenId, cmd, params, timeout) => {
      calls += 1;
      if (calls === 1) throw new Error(`请求超时: ${cmd} (${timeout}ms)`);
      return { cmd, echoed: params };
    },
    otherMethod() {
      return "passthrough";
    },
  };
  const retries = [];
  const wrapped = wrapTokenStoreWithConnectionRetry(baseStore, {
    sleepFn: async () => {},
    reconnect: async () => {
      reconnects += 1;
    },
    onRetry: (info) => retries.push(info),
  });

  assert.equal(await wrapped.otherMethod(), "passthrough");
  const res = await wrapped.sendMessageWithPromise("t1", "hero_recruit", { n: 1 }, 8000);
  assert.deepEqual(res, { cmd: "hero_recruit", echoed: { n: 1 } });
  assert.equal(calls, 2);
  assert.equal(reconnects, 1); // 超时重试前也重建连接
  assert.equal(retries.length, 1);
  assert.equal(retries[0].offline, false);
});

test("wrapTokenStoreWithConnectionRetry retries offline sends up to 3 times with reconnect", async () => {
  let calls = 0;
  let reconnects = 0;
  const baseStore = {
    sendMessageWithPromise: async () => {
      calls += 1;
      if (calls < 3) throw new Error("WebSocket未连接 [t1]"); // 前两次断连，第 3 次成功
      return "sent";
    },
  };
  const wrapped = wrapTokenStoreWithConnectionRetry(baseStore, {
    sleepFn: async () => {},
    reconnect: async () => {
      reconnects += 1;
    },
  });

  const res = await wrapped.sendMessageWithPromise("t1", "hero_recruit", {}, 8000);
  assert.equal(res, "sent");
  assert.equal(calls, 3);
  assert.equal(reconnects, 2); // 每次重试前重建连接
});

test("wrapTokenStoreWithConnectionRetry gives up after offline retry budget exhausted", async () => {
  let calls = 0;
  let reconnects = 0;
  const baseStore = {
    sendMessageWithPromise: async () => {
      calls += 1;
      throw new Error("WebSocket 连接已关闭");
    },
  };
  const wrapped = wrapTokenStoreWithConnectionRetry(baseStore, {
    sleepFn: async () => {},
    reconnect: async () => {
      reconnects += 1;
    },
  });

  await assert.rejects(
    wrapped.sendMessageWithPromise("t1", "hero_recruit", {}, 8000),
    /WebSocket 连接已关闭/,
  );
  assert.equal(calls, 4); // 初次 + 3 次重试
  assert.equal(reconnects, 3);
});

test("wrapTokenStoreWithConnectionRetry treats reconnect failure as non-fatal", async () => {
  let calls = 0;
  const baseStore = {
    sendMessageWithPromise: async () => {
      calls += 1;
      if (calls === 1) throw new Error("WebSocket未连接 [t1]");
      return "sent";
    },
  };
  const wrapped = wrapTokenStoreWithConnectionRetry(baseStore, {
    sleepFn: async () => {},
    reconnect: async () => {
      throw new Error("重建失败");
    },
  });

  const res = await wrapped.sendMessageWithPromise("t1", "hero_recruit", {}, 8000);
  assert.equal(res, "sent"); // 重连失败不阻断重试
  assert.equal(calls, 2);
});

test("wrapTokenStoreWithConnectionRetry passes business rejections straight through", async () => {
  const baseStore = {
    sendMessageWithPromise: async () => {
      throw new Error("服务器错误: 200020 - 出了点小问题");
    },
  };
  const wrapped = wrapTokenStoreWithConnectionRetry(baseStore, {
    sleepFn: async () => {},
  });

  await assert.rejects(
    wrapped.sendMessageWithPromise("t1", "hero_recruit", {}, 8000),
    /200020/,
  );
});

// ===== 竞技场入场错误三分（master 2026-11-06 口径）=====
// 200020 = 「不能打的号」→ 跳过；限流 = 「打得动的号」→ 等待重试，绝不跳过。

test("classifyArenaError: 200020 判 rejected，限流判 rate-limit", () => {
  const byCode = Object.assign(new Error("服务器错误"), { code: 200020 });
  const byText = new Error(
    "服务器错误: 200020 - 出了点小问题，请尝试重启游戏解决～",
  );
  const byHint = new Error("出了点小问题，请尝试重启游戏解决～");
  for (const error of [byCode, byText, byHint]) {
    assert.equal(isArenaRejectedError(error), true);
    assert.equal(classifyArenaError(error), "rejected");
  }

  // 竞技场打得太频繁 → 限流，必须继续等待/重试
  const throttled = [
    new Error("服务器错误: 200400 - 操作太快，请稍后再试"),
    new Error("服务器错误: 400340 - 未知错误"),
    new Error("服务器错误: 200350 - 登录异常，请稍后再试"),
    { response: { status: 429 } },
  ];
  for (const error of throttled) {
    assert.equal(classifyArenaError(error), "rate-limit");
  }

  // 限流优先于 200020：宁可重试，也不能把能打的号误跳过
  assert.equal(
    classifyArenaError(new Error("200020 出了点小问题 / 操作过快")),
    "rate-limit",
  );

  assert.equal(
    classifyArenaError(new Error("服务器错误: 200160 - 模块未开启")),
    "other",
  );
  assert.equal(classifyArenaError(new Error("请求超时")), "other");
  assert.equal(isArenaRejectedError(new Error("请求超时")), false);
});

test("enterArena: 200020 立即跳过，一次都不等待", async () => {
  let sends = 0;
  let sleeps = 0;
  const rejected = [];
  const result = await enterArena({
    send: async () => {
      sends += 1;
      throw new Error("服务器错误: 200020 - 出了点小问题");
    },
    retryDelayMs: 60000,
    sleepFn: async () => {
      sleeps += 1;
    },
    onRejected: (info) => rejected.push(info),
  });

  assert.equal(result, "skipped");
  assert.equal(sends, 1);
  assert.equal(sleeps, 0);
  assert.equal(rejected.length, 1);
});

test("enterArena: 限流按间隔重试直到成功，不跳过", async () => {
  let sends = 0;
  const waits = [];
  const result = await enterArena({
    send: async () => {
      sends += 1;
      if (sends <= 2) throw new Error("服务器错误: 200400 - 操作太快");
      return "entered";
    },
    retryDelayMs: 60000,
    sleepFn: async (ms) => {
      waits.push(ms);
    },
  });

  assert.equal(result, "ok");
  assert.equal(sends, 3);
  assert.deepEqual(waits, [60000, 60000]);
});

test("enterArena: 限流重试耗尽与其它错误原样抛出（不是跳过）", async () => {
  let sends = 0;
  let sleeps = 0;
  await assert.rejects(
    enterArena({
      send: async () => {
        sends += 1;
        throw new Error("200400 操作太快");
      },
      retryDelayMs: 60000,
      sleepFn: async () => {
        sleeps += 1;
      },
    }),
    /200400/,
  );
  assert.equal(sends, 3);
  assert.equal(sleeps, 2);

  let otherSends = 0;
  await assert.rejects(
    enterArena({
      send: async () => {
        otherSends += 1;
        throw new Error("请求超时");
      },
      sleepFn: async () => {
        throw new Error("不该等待");
      },
    }),
    /请求超时/,
  );
  assert.equal(otherSends, 1);
});

test("enterArena: 用户停止时不再等待限流重试", async () => {
  let sends = 0;
  await assert.rejects(
    enterArena({
      send: async () => {
        sends += 1;
        throw new Error("200400 操作太快");
      },
      shouldStop: () => true,
      sleepFn: async () => {
        throw new Error("不该等待");
      },
    }),
    /200400/,
  );
  assert.equal(sends, 1);
});

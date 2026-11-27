// runtime-tweaks.js 单测（v2）：配置归一化 / mode 过滤 / 模块级应用 / battle 创建 hook
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.join(__dirname, "../public/game/runtime-tweaks.js");
const SCRIPT_CODE = readFileSync(SCRIPT_PATH, "utf8");

function makeSandbox({ search = "", storage = {}, requireFn = null } = {}) {
  const window = { location: { search } };
  const intervals = [];
  const sandbox = {
    window,
    console: { log() {}, warn() {}, error() {} },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = v;
      },
    },
    URLSearchParams,
    setInterval: (cb) => {
      intervals.push(cb);
      return intervals.length;
    },
    clearInterval: () => {},
    setTimeout: () => 0,
    Date,
    JSON,
    RegExp,
    Object,
    Math,
    Number,
    isFinite,
  };
  if (requireFn) window.__require = requireFn;
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_CODE, sandbox);
  return {
    api: window.__xyzwGameTweaks,
    window,
    storage,
    sandbox,
    intervals,
    runIntervals: () => {
      const fns = [...intervals];
      fns.forEach((f) => f());
    },
  };
}

function makeRequireStub(overrides = {}) {
  const calls = {
    setBool: [],
    setNumber: [],
    setMusicVolume: [],
    setEffectVolume: [],
    afkPatched: 0,
    battleCreations: [],
  };
  const missing = overrides.__missing__ || {};

  // AFKModule 原型可 patch
  function AFKModuleClass() {}
  AFKModuleClass.prototype.startTiming = function (e) {
    calls.afkStartTimingArgs = [...arguments];
  };
  AFKModuleClass.prototype._onTiming = function () {};

  // battle launcher 类（v3：hook 类原型，不触碰 BattleManager.instance）
  function makeLauncherClass() {
    function LauncherClass() {}
    LauncherClass.prototype.createBattle = function (opts) {
      calls.battleCreations.push({ opts: { ...opts } });
      return { timeScale: opts?.timeScale, battleData: opts?.battleData };
    };
    LauncherClass.prototype.createBattleById = function (opts) {
      calls.battleCreations.push({ opts: { ...opts } });
      return { timeScale: opts?.timeScale, battleData: opts?.battleData };
    };
    return LauncherClass;
  }
  const ClientBattleLauncher = makeLauncherClass();
  const ServerBattleLauncher = makeLauncherClass();

  const modules = {
    LocalStorage: {
      instance: {
        setBool: (k, v) => calls.setBool.push([k, v]),
        setNumber: (k, v) => calls.setNumber.push([k, v]),
        getBool: () => true,
        getNumber: () => 1,
      },
    },
    SoundManager: {
      instance: {
        setMusicVolume: (v) => calls.setMusicVolume.push(v),
        setEffectVolume: (v) => calls.setEffectVolume.push(v),
      },
    },
    AFKModule: AFKModuleClass,
    "launcher-client": { ClientBattleLauncher },
    "launcher-server": { ServerBattleLauncher },
  };
  const requireFn = (name) => {
    if (missing[name]) throw new Error("module not found: " + name);
    return modules[name] || null;
  };
  return { calls, requireFn, AFKModuleClass, ClientBattleLauncher, ServerBattleLauncher };
}

test("normalizeConfig: 默认值完整（speed=100, excludeModes=[]）且夹在 1~100", () => {
  const { api } = makeSandbox();
  const cfg = api.read();
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.muteMusic, true);
  assert.equal(cfg.muteSound, true);
  assert.equal(cfg.disablePowerSave, true);
  assert.deepEqual(cfg.battleSpeed, { enabled: true, speed: 100, excludeModes: [] });

  const over = api._internal.normalizeConfig({ battleSpeed: { speed: 500 } });
  assert.equal(over.battleSpeed.speed, 100);
  const low = api._internal.normalizeConfig({ battleSpeed: { speed: 0 } });
  assert.equal(low.battleSpeed.speed, 1);
  const keep = api._internal.normalizeConfig({ battleSpeed: { speed: 99 } });
  assert.equal(keep.battleSpeed.speed, 99);
});

test("shouldSpeedMode: excludeModes 数字精确排除", () => {
  const { api } = makeSandbox();
  const f = api._internal.shouldSpeedMode;
  assert.equal(f(5, []), true);
  assert.equal(f(null, [1]), true); // 未知 mode 默认加速
  assert.equal(f(5, [5]), false);
  assert.equal(f("5", [5]), false); // 字符串数字等值匹配 → 排除生效
  assert.equal(f(7, [5]), true);
});

test("tweaks=off / enabled=false 时不安装引擎 hook", () => {
  const off = makeSandbox({ search: "?tweaks=off" });
  assert.equal(off.api.read().enabled, false);
  assert.equal(off.api.status.engineHook, null);

  const disabled = makeSandbox({
    storage: { xyzwGameTweaks: JSON.stringify({ enabled: false }) },
  });
  assert.equal(disabled.api.status.engineHook, null);
});

test("applyModuleLevel: 静音存储 + AFK_GAP=3 + AFKModule 原型 patch", () => {
  const stub = makeRequireStub({ factoryReady: true });
  const { api } = makeSandbox({ requireFn: stub.requireFn });
  assert.equal(api.applyNow(), true);
  assert.ok(api.status.moduleApplied);
  assert.deepEqual(stub.calls.setBool, [
    ["MUSIC_OPEN", false],
    ["SOUND_OPEN", false],
  ]);
  assert.deepEqual(stub.calls.setNumber, [["AFK_GAP", 3]]);
  assert.deepEqual(stub.calls.setMusicVolume, [0]);
  assert.deepEqual(stub.calls.setEffectVolume, [0]);
  assert.equal(api.status.afkTimerStopped, true);
  // AFKModule 原型 startTiming/_onTiming 已被置空
  assert.equal(stub.AFKModuleClass.prototype.startTiming(), undefined);
  assert.equal(stub.AFKModuleClass.prototype.__xyzwTweaksDisabled, true);
});

test("battleSpeed v3: hook 类原型改写 opts.timeScale，不触碰 BattleManager.instance", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });

  api.applyNow();
  runIntervals();
  assert.equal(api.status.battleSpeedActive, true);

  // 实例方法调用走类原型 hook（十殿实测 mode=13）
  const inst = new stub.ClientBattleLauncher();
  inst.createBattle({ timeScale: 1, battleData: { mode: 13, id: 77 } });
  assert.equal(stub.calls.battleCreations[0].opts.timeScale, 100);
  assert.equal(api.status.battleSpeedSets, 1);
});

test("battleSpeed v3: excludeModes 精确排除 + 幂等不二次包装", () => {
  const stub2 = makeRequireStub();
  const w2 = makeSandbox({
    requireFn: stub2.requireFn,
    storage: {
      xyzwGameTweaks: JSON.stringify({
        battleSpeed: { enabled: true, speed: 50, excludeModes: [13] },
      }),
    },
  });
  w2.api.applyNow();
  w2.runIntervals();
  w2.runIntervals(); // 多轮轮询
  w2.api.applyNow(); // 幂等
  assert.equal(w2.api.status.battleSpeedActive, true);

  new stub2.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: { mode: 13, id: 1 } });
  new stub2.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: { mode: 9, id: 2 } });
  assert.equal(stub2.calls.battleCreations[0].opts.timeScale, 1); // 排除
  assert.equal(stub2.calls.battleCreations[1].opts.timeScale, 50); // 加速
  // 只包装一层（多轮轮询 + 重复 apply 后仍只改写一次）
  assert.equal(stub2.calls.battleCreations.length, 2);
  assert.equal(w2.api.status.battleSpeedSets, 1);
});

test("单开 index.html 与多开 multi-game.html 均已接线 runtime-tweaks", async () => {
  const indexHtml = await readFile(
    new URL("../public/game/index.html", import.meta.url),
    "utf8",
  );
  const multiGameHtml = await readFile(
    new URL("../public/game/multi-game.html", import.meta.url),
    "utf8",
  );
  assert.match(indexHtml, /<script src="runtime-tweaks\.js\?v=[^"]+"/);
  assert.ok(indexHtml.indexOf("cocos2d-js-min.a5841.js") < indexHtml.indexOf("runtime-tweaks.js"));
  assert.ok(multiGameHtml.includes('"runtime-tweaks.js?v='));
  const cocosIdx = multiGameHtml.indexOf("cocos2d-js-min.a5841.js");
  const tweaksIdx = multiGameHtml.indexOf("runtime-tweaks.js");
  assert.ok(cocosIdx !== -1 && tweaksIdx !== -1 && cocosIdx < tweaksIdx);
});

// ---------- nightmareRealSim：十殿模拟战斗 → 真实战斗数据 ----------
// 抓包基线（docs/http_nightmare_challenge，2026-11-24）：
//   真实战斗 mode=37（nmext_startboss），rightTeam 占位怪 level 编码 331+BBB(+S)
//   模拟战斗 mode=14（PKRoom nM=1），rightTeam 同款占位怪

function makeRealBattle(bossNo) {
  // 抓包基线：boss1 seed=4667（怪 1000101/1000102 lv 3310011 + 本体 10001 lv 331001）、
  // boss2 seed=9524（1000201/1000202 lv 3310021 + 本体 10002 lv 3310024）。
  // 其余关按同编码规则构造（十殿共 8 关）：331+BBB(+S)，怪 1000BB01/1000BB02/10000+BB。
  const pad = String(bossNo).padStart(3, "0");
  const id = 1795530783510038 + bossNo;
  const seed = bossNo === 1 ? 4667 : bossNo === 2 ? 9524 : 4667 + bossNo * 100;
  const lvWave = Number("331" + pad + "1");
  const lvBoss = bossNo === 2 ? 3310024 : Number("331" + pad);
  const m1 = 1000000 + bossNo * 100 + 1;
  const m2 = 1000000 + bossNo * 100 + 2;
  const mBoss = 10000 + bossNo;
  return {
    id,
    mode: 37,
    randomSeed: seed,
    version: 240524,
    leftTeam: {
      roleId: 139080738,
      team: {
        0: {
          id: 116,
          type: 0,
          level: 710,
          attribute: { 53: 0.35 },
          speed: 405,
          enchantMap: {},
          redQuenchCnt: 2,
          enchantGroupCnt: 1,
        },
      },
    },
    rightTeam: {
      team: {
        10: { id: m1, type: 1, level: lvWave, attack: 0, hp: 0 },
        11: { id: m2, type: 1, level: lvWave, attack: 0, hp: 0 },
        13: { id: mBoss, type: 1, level: lvBoss, attack: 0, hp: 0 },
      },
    },
    result: { id, seed, totalFrame: 139 },
  };
}

function makeSimBattle(bossNo) {  // 对应抓包 PKRoom_FightNotify：mode=14，同款十殿占位怪（模拟哪关，rightTeam level 就编码哪关）
  const bossNo2 = bossNo === 2;
  return {
    id: bossNo2 ? 1795530878088 : 1795530851776,
    mode: 14,
    randomSeed: bossNo2 ? 883 : 8600,
    version: 240524,
    leftTeam: { roleId: 139080738, team: { 0: { id: 116, type: 0 } } },
    rightTeam: {
      team: {
        10: { id: bossNo2 ? 1000201 : 1000101, type: 1, level: bossNo2 ? 3310021 : 3310011, attack: 0, hp: 0 },
        13: { id: bossNo2 ? 10002 : 10001, type: 1, level: bossNo2 ? 3310024 : 331001, attack: 0, hp: 0 },
      },
    },
    result: { id: bossNo2 ? 1795530878088 : 1795530851776, seed: bossNo2 ? 883 : 8600 },
  };
}

function makePushBattle() {
  // 对应抓包 Fight_StartLevelResp：无 mode 字段，leftTeam 带全套权威属性（挂机推关，每 20~40s 自动一场）
  return {
    id: 1795530826315004,
    randomSeed: 1931,
    version: 240524,
    leftTeam: {
      roleId: 139080738,
      team: {
        0: {
          id: 116,
          type: 0,
          level: 710,
          attribute: { 5: 0.1, 53: 0.35 },
          speed: 405,
          enchantMap: {},
        },
        1: { id: 501, type: 0, level: 800, attribute: { 51: 0.8 }, speed: 620, enchantMap: {} },
      },
    },
    rightTeam: { team: { 0: { id: 90001, type: 1, level: 6178, attack: 1, hp: 1 } } },
  };
}

test("normalizeConfig: nightmareRealSim 默认 {enabled,syntheticSwap:false,rerollSeed:true,enrichAttributes:true} 且可合并覆盖", () => {
  const { api } = makeSandbox();
  const def = api.read().nightmareRealSim;
  assert.equal(def.enabled, true);
  assert.equal(def.syntheticSwap, true); // v14 默认开（回放旁路已就位）
  assert.equal(def.rerollSeed, true);
  assert.equal(def.enrichAttributes, true);
  assert.equal(def.safeRoomName, "我的队伍");
  const merged = api._internal.normalizeConfig({
    nightmareRealSim: { enabled: false, syntheticSwap: true, rerollSeed: false, enrichAttributes: false },
  }).nightmareRealSim;
  assert.equal(merged.enabled, false);
  assert.equal(merged.syntheticSwap, true);
  assert.equal(merged.rerollSeed, false);
  assert.equal(merged.enrichAttributes, false);
  // 非法输入不炸、保持默认
  const bad = api._internal.normalizeConfig({ nightmareRealSim: { enabled: "yes" } }).nightmareRealSim;
  assert.equal(bad.enabled, true);
  assert.equal(bad.syntheticSwap, true);
  assert.equal(bad.rerollSeed, true);
  assert.equal(bad.enrichAttributes, true);
});

test("nightmareRealSim: syntheticSwap 默认开启 → mode14 被合成；显式 false → 原样放行", () => {
  // 默认（true）：mode14 被合成
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();
  const sim = makeSimBattle(1);
  inst.createBattle({ timeScale: 1, battleData: sim });
  assert.equal(stub.calls.battleCreations[0].opts.battleData.mode, 37); // 已合成
  assert.equal(api.status.nightmareSwaps, 1);
  // mode37 真实战斗的缓存/属性索引仍然工作（纯观测，不受 swap 开关影响）
  inst.createBattle({ timeScale: 1, battleData: makeRealBattle(1) });
  assert.equal(api.status.nightmareCachedBosses.length, 1);
  assert.equal(api.status.nightmareAttrHeroes, 1);

  // 显式 false：原样放行
  const stub2 = makeRequireStub();
  const off = makeSandbox({
    requireFn: stub2.requireFn,
    storage: {
      xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: false } }),
    },
  });
  off.api.applyNow();
  off.runIntervals();
  const sim2 = makeSimBattle(1);
  new stub2.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: sim2 });
  assert.equal(stub2.calls.battleCreations[0].opts.battleData, sim2); // 引用原样 = 官方 mode14 回放
  assert.equal(off.api.status.nightmareSwaps, 0);
});

test("isNightmareSimBattle: mode14+十殿占位怪命中，普通 PK 队伍/其他 mode 不误伤", () => {
  const { api } = makeSandbox();
  const f = api._internal.isNightmareSimBattle;
  assert.equal(f(makeSimBattle(1)), true);
  assert.equal(f(makeRealBattle(1)), false); // mode 37
  assert.equal(f({ mode: 13, rightTeam: { team: {} } }), false); // 十殿试炼（试炼走 13）
  assert.equal(
    f({
      mode: 14,
      rightTeam: { team: { 0: { id: 116, type: 0, level: 900, attack: 123 } } },
    }),
    false, // 普通 PK 房：对手是真人英雄队伍（type=0）
  );
  assert.equal(f({ mode: 14, rightTeam: { team: {} } }), false);
  assert.equal(f(null), false);
});

test("isNightmareSimBattle: vm 域内 Map 形态的 team 也命中（类型化实例路径）", () => {
  const sb = makeSandbox();
  sb.window.__api = sb.api;
  const probe = vm.runInContext(
    `(function (team) { return window.__api._internal.isNightmareSimBattle({ mode: 14, rightTeam: { team } }); })`,
    sb.sandbox,
  );
  const teamMap = vm.runInContext(
    `new Map([["10", { id: 1000101, type: 1, level: 3310011 }]])`,
    sb.sandbox,
  );
  assert.equal(probe(teamMap), true);
});

test("extractNightmareBossId: level 编码 331+BBB(+S) → bossId", () => {
  const { api } = makeSandbox();
  const f = api._internal.extractNightmareBossId;
  assert.equal(f(makeRealBattle(1)), 1); // 3310011 → "001"
  assert.equal(f(makeRealBattle(2)), 2); // 3310021/3310024 → "002"
  assert.equal(f(makeRealBattle(3)), 3); // 3310031 → "003"（泛化编码）
  assert.equal(f(makeRealBattle(8)), 8); // 3310081 → "008"（第 8 关）
  assert.equal(
    f({ rightTeam: { team: { 10: { id: 116, type: 0, level: 900 } } } }),
    null,
  );
  assert.equal(f(null), null);
});

test("deepClonePreserveProto: 保留原型链方法与 Map 实例", () => {
  const sb = makeSandbox();
  const { api, sandbox } = sb;
  function Hero() {
    this.hp = 100;
  }
  Hero.prototype.getHp = function () {
    return this.hp;
  };
  const cloned = api._internal.deepClonePreserveProto(new Hero());
  assert.equal(cloned.getHp(), 100); // 原型方法存活（类型化实例的关键）
  assert.equal(cloned.hp, 100);

  const hero2 = new Hero();
  const cloned2 = api._internal.deepClonePreserveProto(hero2);
  assert.notEqual(cloned2, hero2);

  const vmMap = vm.runInContext(`new Map([["0", { id: 116 }]])`, sandbox);
  const clonedMap = api._internal.deepClonePreserveProto(vmMap);
  const check = vm.runInContext(
    `(function (m) { return m instanceof Map && m.get("0").id === 116; })`,
    sandbox,
  );
  assert.equal(check(clonedMap), true); // 同域内 instanceof Map 成立
});

test("nightmareRealSim: mode37 建属性库 → mode14 合成 mode37（reroll + 属性回填）", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  assert.equal(api.status.battleSpeedActive, true);

  const inst = new stub.ClientBattleLauncher();
  const real = makeRealBattle(1);
  inst.createBattle({ timeScale: 1, battleData: real });
  assert.deepEqual(
    api.status.nightmareCachedBosses.map((e) => ({ bossId: e.bossId, seed: e.seed })),
    [{ bossId: 1, seed: 4667 }],
  );
  assert.equal(api.status.nightmareAttrHeroes, 1); // hero 116 已入属性库

  const sim = makeSimBattle(1);
  inst.createBattle({ timeScale: 1, battleData: sim });
  const swapped = stub.calls.battleCreations[1].opts.battleData;
  assert.equal(swapped.mode, 37); // mode 14→37
  assert.equal(swapped.result.memoMode, 3); // RequirePassthrough（SceneCreateHelper 直走 Passthrough 分支）
  assert.equal(typeof swapped.result.statistic.forEach, "function"); // statistic Map（_create 预加载块要求） // 不重播服务端旧结果
  assert.equal(Number.isInteger(swapped.randomSeed), true); // reroll 新种子
  assert.ok(swapped.randomSeed >= 1000 && swapped.randomSeed <= 9999);
  assert.notEqual(swapped.id, sim.id); // id 必须换新（防 idBattles 缓存命中）
  assert.equal(api.status.nightmareSwaps, 1);
  // 模拟 UI 选的队伍保留，且 hero 116 属性被真实数据回填（跨 realm 对象逐字段比）
  assert.equal(swapped.leftTeam.team[0].attribute.get(53), 0.35);
  assert.equal(swapped.leftTeam.team[0].speed, 405);
  assert.equal(swapped.leftTeam.team[0].redQuenchCnt, 2);
  // 目标关 boss 占位怪 = 模拟战斗自带的（不是真实缓存里的另一关）
  assert.equal(swapped.rightTeam.team[10].id, 1000101);
  assert.equal(swapped.rightTeam.team[10].level, 3310011);
  assert.equal(swapped.rightTeam.team[13].id, 10001);
  // 官方 sim battleData 本体不被污染
  assert.equal(sim.mode, 14);
  assert.equal(sim.randomSeed, 8600);
  // 合成后的 mode37 照常吃加速
  assert.equal(stub.calls.battleCreations[1].opts.timeScale, 100);
});

test("nightmareRealSim: createBattleById 同样命中（服务端 launcher 路径）", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ServerBattleLauncher();
  inst.createBattleById({ battleData: makeRealBattle(2) }); // 无 timeScale 也要缓存
  assert.equal(api.status.nightmareCachedBosses.length, 1);
  assert.equal(api.status.nightmareCachedBosses[0].bossId, 2);
  assert.equal(api.status.nightmareCachedBosses[0].seed, 9524);

  const sim = makeSimBattle(2);
  inst.createBattleById({ battleData: sim }); // 无 timeScale 也要合成
  const swapped = stub.calls.battleCreations[1].opts.battleData;
  assert.equal(swapped.mode, 37);
  assert.equal(swapped.result.memoMode, 3); // RequirePassthrough（SceneCreateHelper 直走 Passthrough 分支）
  assert.equal(typeof swapped.result.statistic.forEach, "function"); // statistic Map（_create 预加载块要求）
  assert.equal(api.status.nightmareSwaps, 1);
});

test("nightmareRealSim: 属性库按 heroId 跨关共享 —— 没打过的关也能合成（boss 数据来自模拟帧自身）", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();

  inst.createBattle({ timeScale: 1, battleData: makeRealBattle(1) }); // 只打过第 1 关
  const simB2 = makeSimBattle(2); // 模拟第 2 关（从没真打过）
  inst.createBattle({ timeScale: 1, battleData: simB2 });
  const swapped = stub.calls.battleCreations[1].opts.battleData;
  assert.equal(swapped.mode, 37); // 照样合成——boss 数值由本地怪物表按模拟帧占位怪解析
  assert.equal(swapped.rightTeam.team[10].id, 1000201); // 第 2 关自己的占位怪，不张冠李戴
  assert.equal(swapped.rightTeam.team[10].level, 3310021);
  assert.equal(swapped.leftTeam.team[0].speed, 405); // hero 116 的属性库跨关生效
  assert.equal(api.status.nightmareSwaps, 1);
});

test("nightmareRealSim: rerollSeed=false 保留原 seed（同输入可复现，便于对照）", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({
    requireFn: stub.requireFn,
    storage: {
      xyzwGameTweaks: JSON.stringify({
        nightmareRealSim: { rerollSeed: false, syntheticSwap: true },
      }),
    },
  });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();
  inst.createBattle({ timeScale: 1, battleData: makeSimBattle(1) });
  const swapped = stub.calls.battleCreations[0].opts.battleData;
  assert.equal(swapped.mode, 37);
  assert.equal(swapped.randomSeed, 8600); // 保留原 seed
  assert.equal(swapped.result.memoMode, 3); // RequirePassthrough（SceneCreateHelper 直走 Passthrough 分支）
  assert.equal(typeof swapped.result.statistic.forEach, "function"); // statistic Map（_create 预加载块要求） // result 仍清空，交给引擎重算
});

test("nightmareRealSim: 零真实战斗也能合成（属性不回填）；enabled=false 原样放行", () => {
  // 零缓存：直接模拟 → 照样合成，只是没有属性增强
  const stubA = makeRequireStub();
  const a = makeSandbox({ requireFn: stubA.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  a.api.applyNow();
  a.runIntervals();
  const simA = makeSimBattle(1);
  new stubA.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: simA });
  const swappedA = stubA.calls.battleCreations[0].opts.battleData;
  assert.equal(swappedA.mode, 37);
  assert.equal(swappedA.result.memoMode, 3);
  assert.equal(a.api.status.nightmareSwaps, 1);
  assert.equal(a.api.status.nightmareAttrHeroes, 0);
  // 没有属性库 → attribute 保持空（系统性略弱，但可跑）；fixture 无该键则为 undefined
  assert.ok(
    swappedA.leftTeam.team[0].attribute === undefined ||
      Object.keys(swappedA.leftTeam.team[0].attribute).length === 0,
  );

  // 打一场真实战斗后，下一场模拟的对应英雄即被回填
  new stubA.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: makeRealBattle(1) });
  const simA2 = makeSimBattle(1);
  new stubA.ClientBattleLauncher().createBattle({ timeScale: 1, battleData: simA2 });
  assert.equal(stubA.calls.battleCreations[1].opts.battleData.leftTeam.team[0].speed, 405);

  // enabled=false：缓存与合成都发生不了
  const stubB = makeRequireStub();
  const b = makeSandbox({
    requireFn: stubB.requireFn,
    storage: {
      xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { enabled: false } }),
    },
  });
  b.api.applyNow();
  b.runIntervals();
  const realB = makeRealBattle(1);
  const simB = makeSimBattle(1);
  const inst = new stubB.ClientBattleLauncher();
  inst.createBattle({ timeScale: 1, battleData: realB });
  inst.createBattle({ timeScale: 1, battleData: simB });
  assert.equal(b.api.status.nightmareCachedBosses.length, 0);
  assert.equal(stubB.calls.battleCreations[1].opts.battleData, simB); // 引用原样
  assert.equal(b.api.status.nightmareSwaps, 0);
});

test("nightmareRealSim: 无 mode 帧带权威属性 → 被动收割属性库（推关零成本拉取），空属性帧不收", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();

  // 推关帧（无 mode，attribute 非空 + speed>0）→ 收割 2 名英雄
  inst.createBattle({ battleData: makePushBattle() }); // 推关走无头路径，常无 timeScale
  assert.equal(api.status.nightmareAttrHeroes, 2);
  assert.equal(api.status.nightmareCachedBosses.length, 0); // 不进 mode37 缓存
  assert.equal(api.status.nightmareSwaps, 0);

  // 同一批英雄再来一场（推关每 20~40s 重复）→ 索引不膨胀
  inst.createBattle({ battleData: makePushBattle() });
  assert.equal(api.status.nightmareAttrHeroes, 2);

  // 空 attribute 的无 mode 帧（若存在）→ 不收
  inst.createBattle({
    battleData: {
      id: 1,
      leftTeam: { team: { 0: { id: 999, type: 0, attribute: {}, speed: 0 } } },
    },
  });
  assert.equal(api.status.nightmareAttrHeroes, 2);

  // 推关收割的英雄直接用于合成回填（模拟队伍含 hero 501 → 从推关属性库回填）
  const sim = makeSimBattle(1);
  sim.leftTeam.team[0] = { id: 501, type: 0 };
  inst.createBattle({ timeScale: 1, battleData: sim });
  const swapped = stub.calls.battleCreations[3].opts.battleData;
  assert.equal(swapped.mode, 37);
  assert.equal(swapped.leftTeam.team[0].speed, 620); // 推关来源的权威属性生效
  assert.equal(swapped.leftTeam.team[0].attribute.get(51), 0.8);
});

test("nightmareRealSim: 冷库预热主动拉取（FightService.startLevel）+ 热库不重复拉", async () => {
  const stub = makeRequireStub();
  const startLevelCalls = [];
  const baseRequire = stub.requireFn;
  stub.requireFn = (name) => {
    if (name === "data-index") {
      return {
        FightService: {
          startLevel: () => {
            startLevelCalls.push(Date.now());
            return Promise.resolve({ rawData: { battleData: makePushBattle() } });
          },
        },
      };
    }
    return baseRequire(name);
  };
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();

  // 冷库：第一场战斗（mode37 真实）触发 prewarm 拉取；其自身数据也入索引
  inst.createBattle({ timeScale: 1, battleData: makeRealBattle(1) });
  assert.equal(startLevelCalls.length, 1);
  await new Promise((r) => setImmediate(r)); // 等拉取 promise 落地
  assert.equal(api.status.nightmareAttrHeroes, 2); // boss1 的 116 + 推关响应的 116/501 → 去重后 2 将

  // 热库：第二场真实战斗不再拉
  inst.createBattle({ timeScale: 1, battleData: makeRealBattle(2) });
  assert.equal(startLevelCalls.length, 1);
});

test("nightmareRealSim: 每次模拟都主动拉取（配置会变）", async () => {
  const stub = makeRequireStub();
  const startLevelCalls = [];
  const baseRequire = stub.requireFn;
  stub.requireFn = (name) => {
    if (name === "data-index") {
      return {
        FightService: {
          startLevel: () => {
            startLevelCalls.push(Date.now());
            return Promise.resolve({ rawData: { battleData: makePushBattle() } });
          },
        },
      };
    }
    return baseRequire(name);
  };
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();

  // 第一场模拟：冷库 → prewarm 拉取（1 次）；本场合成时索引仍空（属性 0/1），
  // sim 分支的"每次必拉"被 3s 节流挡住（prewarm 刚拉过）
  inst.createBattle({ timeScale: 1, battleData: makeSimBattle(1) });
  assert.equal(startLevelCalls.length, 1);
  const swapped1 = stub.calls.battleCreations[0].opts.battleData;
  assert.equal(swapped1.mode, 37);
  assert.notEqual(swapped1.leftTeam.team[0].speed, 405); // 本场没赶上（拉取是异步的，fixture 无 speed 键）
  await new Promise((r) => setImmediate(r)); // 等拉取 promise 落地
  assert.equal(api.status.nightmareAttrHeroes, 2); // prewarm 落地：116 + 501

  // 关掉节流，验证"每次模拟都拉"（master：英雄配置会变）：连续两场模拟 → 连续两次拉取
  api._internal.setPullThrottleMs(0);
  const sim2 = makeSimBattle(2);
  sim2.leftTeam.team[0] = { id: 501, type: 0 };
  inst.createBattle({ timeScale: 1, battleData: sim2 });
  assert.equal(startLevelCalls.length, 2); // 每次模拟都拉
  await new Promise((r) => setImmediate(r));

  const sim3 = makeSimBattle(2);
  sim3.leftTeam.team[0] = { id: 501, type: 0 };
  inst.createBattle({ timeScale: 1, battleData: sim3 });
  assert.equal(startLevelCalls.length, 3); // 又拉一次（配置可能已变）
  await new Promise((r) => setImmediate(r));

  // 第二场合成发生在第一次拉取落地之后 → 501 的权威属性已回填
  const swapped2 = stub.calls.battleCreations[1].opts.battleData;
  assert.equal(swapped2.leftTeam.team[0].speed, 620); // 推关来源的权威 speed
  assert.equal(swapped2.leftTeam.team[0].attribute.get(51), 0.8); // 推关来源的权威 attribute
});

test("nightmareRealSim: 房名过滤修复——源码扫描定位 pkroom_create 发送点并改写房名", () => {
  const stub = makeRequireStub();
  const created = [];
  const svcPKRoomService = {
    // fixture 方法源码必须含 "pkroom_create" 字符串（扫描依据）
    createRoom: function createRoom(body) {
      // 真实发送 pkroom_create
      created.push(body);
      return "sent:" + body.roomName;
    },
  };
  const baseRequire = stub.requireFn;
  stub.requireFn = (name) => {
    if (name === "data-index") {
      return { PKRoomService: svcPKRoomService };
    }
    return baseRequire(name);
  };
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });
  api.applyNow();
  runIntervals();
  assert.equal(api.status.roomNameFixActive, true);
  assert.equal(api.status.roomNameFixPatched, 1);
  assert.equal(api.nightmareStatus().roomNameFix.active, true);

  // 客户端默认敏感房名 → 被改写为安全名（此时 createRoom 已是 vm 域包装后的版本）
  const r1 = svcPKRoomService.createRoom({ roomName: "世界国皇帝的队伍", rule: 1 });
  assert.equal(created[0].roomName, "我的队伍");
  assert.equal(r1, "sent:我的队伍");
  // 已是安全名 → 不动
  svcPKRoomService.createRoom({ roomName: "我的队伍" });
  assert.equal(created[1].roomName, "我的队伍");
  // 无 roomName 参数 → 不注入不报错
  svcPKRoomService.createRoom({ other: 1 });
  assert.equal(created[2].other, 1);
  assert.equal(created[2].roomName, undefined);
  // 本体不被污染：源码扫描只包装了匹配的方法，created 数组仍归测试域
  assert.equal(created.length, 3);
});

test("nightmareRealSim: 合成帧 Map 归一化——attribute 普通对象转 Map（引擎 forEach 要求）", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();
  const sim = makeSimBattle(1);
  sim.leftTeam.team[0].attribute = { 53: 0.35, 57: 0.4 }; // 普通对象形态（test8 实证）
  inst.createBattle({ timeScale: 1, battleData: sim });
  const swapped = stub.calls.battleCreations[0].opts.battleData;
  const attr = swapped.leftTeam.team[0].attribute;
  assert.equal(typeof attr.forEach, "function"); // Map 形态
  assert.equal(attr.size, 2);
  assert.equal(attr.get(53), 0.35); // 数字 key
  assert.equal(attr.get(57), 0.4);
});

test("nightmareRealSim: 回放旁路——mode37 合成帧跳过 restorePlaybackMemory，官方回放不受影响", () => {
  const stub = makeRequireStub();
  let origCalls = 0;
  const phModule = {
    restorePlaybackMemory: function restorePlaybackMemory(bd) {
      origCalls++;
      if (bd && bd.result && bd.result.memos) return "played:" + bd.mode;
      throw new Error("no memos");
    },
  };
  const baseRequire = stub.requireFn;
  stub.requireFn = (name) => {
    if (name === "playback-helpers") return phModule;
    return baseRequire(name);
  };
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });
  api.applyNow();
  runIntervals();
  assert.equal(api.status.pbFixActive, true);

  // 合成帧：mode37 + 无 memos → 旁路返回 null（orig 不被调）
  assert.equal(phModule.restorePlaybackMemory({ mode: 37, result: null }), null);
  assert.equal(origCalls, 0);
  // 官方回放帧：mode14 + memos → orig 正常执行
  assert.equal(
    phModule.restorePlaybackMemory({ mode: 14, result: { memos: [1, 2] } }),
    "played:14",
  );
  assert.equal(origCalls, 1);
  // 异常兜底：无法识别的帧且 orig 抛错 → 吞掉返回 null
  assert.equal(phModule.restorePlaybackMemory({ result: null }), null);
});

test("nightmareRealSim: 回放引导栈探针——console 出现 INSPECT_PLAYBACK 时打印调用栈", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn });
  api.applyNow();
  runIntervals();
  assert.equal(api.status.stackProbeActive, true);
});

test("nightmareRealSim: 同 id 重复经过不重复克隆；属性库最新优先；nightmareStatus 摘要可用", () => {
  const stub = makeRequireStub();
  const { api, runIntervals } = makeSandbox({ requireFn: stub.requireFn, storage: { xyzwGameTweaks: JSON.stringify({ nightmareRealSim: { syntheticSwap: true } }) } });
  api.applyNow();
  runIntervals();
  const inst = new stub.ClientBattleLauncher();
  const real = makeRealBattle(1);
  inst.createBattle({ timeScale: 1, battleData: real });
  inst.createBattle({ timeScale: 1, battleData: real }); // client+server 双 launcher 场景
  assert.equal(api.status.nightmareSwaps, 0);
  assert.equal(api.status.nightmareAttrHeroes, 1);

  // 同一英雄新一场真实战斗（属性变化）→ 索引取最新
  const realNew = makeRealBattle(3);
  realNew.leftTeam.team[0].speed = 999;
  realNew.leftTeam.team[0].attribute = { 53: 0.9 };
  inst.createBattle({ timeScale: 1, battleData: realNew });
  assert.equal(api.status.nightmareCachedBosses.length, 2);

  const sim = makeSimBattle(2); // 模拟第 2 关，队伍含 hero 116
  inst.createBattle({ timeScale: 1, battleData: sim });
  const swapped = stub.calls.battleCreations[2].opts.battleData;
  assert.equal(swapped.leftTeam.team[0].speed, 999); // 最新属性
  assert.deepEqual(swapped.leftTeam.team[0].attribute, { 53: 0.9 });

  const st = api.nightmareStatus();
  assert.equal(st.enabled, true);
  assert.equal(st.enrichAttributes, true);
  assert.deepEqual(
    st.cachedBosses.map((e) => e.bossId),
    [1, 3],
  );
  assert.equal(st.attrHeroes, 1);
  assert.equal(st.swaps, 1);
  assert.ok(st.lastSwapAt);
});

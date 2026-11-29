/*
 * runtime-tweaks.js — 游戏运行时增强（单开 index.html / 多开 multi-game.html 通用）
 *
 * 功能（均基于反编译实锤，2026-10-02，game bundle 2.48.2 / 22c3b）：
 *  1. muteMusic / muteSound — 进游戏直接静音。
 *     存储键 "MUSIC_OPEN"/"SOUND_OPEN"（LocalStorage, GLOBAL scope）+ cc.audioEngine 引擎级 hook 双保险。
 *     SoundManager 切后台/回前台会从存储重读开关，故写存储即可全生命周期生效。
 *  2. disablePowerSave — 关"省电模式"（AFK 屏保，master 指认：游戏内部就叫省电模式）。
 *     游戏档位 AFKGapConfig=[30秒,3分钟,5分钟,永不]；写 "AFK_GAP"=3（永不档，time=-1 →
 *     startTiming 里 e<=0 直接 return，定时器根本不装）。另探测模块管理器拿 AFKModule
 *     实例调 stopTiming() 清掉已装上的旧定时器（避免启动后头三分钟弹一次）。
 *  3. battleSpeed — 战斗本地加速（默认 x100，全部战斗）。
 *     hook launcher-client.ClientBattleLauncher / launcher-server.ServerBattleLauncher
 *     类原型的 createBattle/createBattleById 入参：opts.timeScale 强制改为目标速度
 *     → battle 出生即加速。timeScale 只缩放本地动画播放节奏（battle update 里
 *     dt *= timeScale），不发任何协议帧；战斗胜负由服务端计算并下发
 *     （与微信端改 js 文件加速同一原理）。
 *     ⚠️ v3 根因修复：v2 轮询访问 BattleManager.instance 会提前触发游戏 BattleManager
 *     组件创建与 init（_getInstance 首次访问同步跑 onLoad），打乱游戏时序导致切号后
 *     _battleFactory=null 崩溃（PAUSE_BATTLE of null）。v3 只 hook 类原型，绝不触碰
 *     instance；console 打印每次创建的 battleData.mode，供 excludeModes 精确排除。
 *  4. nightmareRealSim — 十殿(星级挑战)内置模拟战斗（2026-11-24/25，抓包+bin 实测）。
 *     🔴 合成改写结论（2026-11-25 failed 抓包实证）：PKRoom 战斗场景由 memos 回放驱动
 *     （battleData.result.memos → Playback header → 帧回放）；把 mode14 改写成 mode37 合成帧
 *     （result 清空无 memos）→ 回放头解析静默失败 → 战场双方都不出场（空战场）。
 *     ⇒ mode37 合成拆为独立开关 syntheticSwap；v14（回放旁路就位后）默认 true。
 *     真实规则模拟走 scripts/模拟对战.js（无头引擎 mode37，不经 PKRoom 场景）。
 *     保留并默认开启的部分：
 *       ① 房名过滤修复（safeRoomName）：官方默认房名 <角色名>的队伍，角色名撞敏感词
 *          （如"皇帝"）→ pkroom_create 200110 内容包含非法字符 → 建房必失败（bin 实测变体矩阵：
 *          世界国皇帝的队伍✗ / 世界国的队伍✓ / 23号战士的队伍✓ / 纯ASCII✗）。
 *          实现：扫 data-index 各服务函数源码定位 pkroom_create 发送点（字符串常量不受混淆
 *          影响），包装改写 args[0].roomName → safeRoomName（"我的队伍"，bin 实测敏感名角色
 *          建房+战斗全链路成功）。
 *       ② mode37 真实战斗缓存 + 逐英雄属性库（无 mode 推关帧被动收割 + mode37 索引）
 *          —— 仅 syntheticSwap=true 时被合成消费；默认关闭下为纯观测。
 *     协议层实测定论（bin nmsim 全流程）：模拟战斗服务端链路完全正常
 *     （mode14 memoMode1 memos/服务端引擎 1f19ff1214/约 100ms 全到），9763 服不撞词角色
 *     默认房名全流程成功且打赢；9751 服"世界国皇帝"仅毁于房名过滤（customName=false 改名未落地）。
 *
 * 注入方式：游戏本体 bundle（game/index.*.jsc 解密后 eval 执行）自带模块加载器
 * window.__require，本脚本在 cc 引擎加载后立即 hook 引擎音频，然后轮询模块就绪再操作。
 * 游戏 CDN 版本升级若改名/改结构：所有访问 try/catch 跳过 + console 日志，绝不弄挂游戏。
 *
 * 配置：localStorage "xyzwGameTweaks"（多开窗口经 storage-bridge 自动按 scope 隔离）。
 * URL 快速开关：?tweaks=off 强制停用本次会话。
 * 宿主 API：window.__xyzwGameTweaks = { version, read, write, applyNow, status, _internal }
 */
;(function () {
  "use strict"

  var STORAGE_KEY = "xyzwGameTweaks"
  var VERSION = "20261124.18"
  var MODULE_POLL_INTERVAL = 500
  var MODULE_POLL_MAX = 120 // 500ms * 120 = 60s

  var PAGE_PARAMS = new URLSearchParams(window.location.search)

  function log() {
    var args = Array.prototype.slice.call(arguments)
    args.unshift("[runtime-tweaks]")
    console.log.apply(console, args)
  }
  function warn() {
    var args = Array.prototype.slice.call(arguments)
    args.unshift("[runtime-tweaks]")
    console.warn.apply(console, args)
  }

  // ---------- 配置 ----------

  function defaultConfig() {
    return {
      enabled: true,
      muteMusic: true,
      muteSound: true,
      disablePowerSave: true,
      battleSpeed: {
        enabled: true,
        speed: 100,
        // 排除的战斗类型（battleData.mode 数字数组）；默认空 = 全部战斗加速。
        // console 会打印每次创建战斗的 mode 值，定位十殿的数字后可精确排除其它类型。
        excludeModes: [],
      },
      nightmareRealSim: {
        // 十殿(星级挑战)内置模拟战斗（见文件头注释 4）
        enabled: true,
        // 🔴 mode37 合成改写：**默认开启**（2026-11-27 v14）——回放旁路补丁（playback-helpers
        // .restorePlaybackMemory 对 mode37 返回 null → n.create 白名单不含 37 → RequirePassthrough
        // → 引擎本地实时演算）已就位，合成帧可正常渲染。要回退官方 mode14 回放：
        // 在【游戏 iframe 的 console 上下文】跑 __xyzwGameTweaks.write({nightmareRealSim:{syntheticSwap:false}})
        // （⚠️ DevTools 默认上下文是顶层页面，那里没有 __xyzwGameTweaks）
        syntheticSwap: true,
        // 🔴 2026-11-29 默认改 false：重掷 seed → 演算结果与服务端真实结果不同
        //（master 实测：实际打输但演算算赢）。保留服务端 seed + 同帧数据 → 同引擎同规则
        // → 演算结果与真实一致。要看分布时用 write({nightmareRealSim:{rerollSeed:true}})
        rerollSeed: false,
        // 🔴 模拟战斗倍速（master 2026-11-29 定稿：模拟=星级挑战模拟，研究过程要看清
        // → 2 倍速；100 倍是周常任务效率档，不适用模拟）
        simTimeScale: 2,
        // true = 按 heroId 从真实战斗缓存回填 attribute/speed/enchantMap（打过的英雄=权威属性）
        enrichAttributes: true,
        // pkroom_create 房名改写：官方默认房名 = <角色名>的队伍，角色名撞敏感词
        // （如"皇帝"）→ 200110 内容包含非法字符 → 建房必失败（2026-11-25 bin 实测）。
        // 改写为安全名让所有角色都能用模拟；空串 = 不改写
        safeRoomName: "我的队伍",
        // 🔍 诊断探针：console 出现 INSPECT_PLAYBACK / battle 创建 时打印调用栈（new Error().stack），
        // 用于定位回放引导函数（2026-11-25 RE 需要）；平时可关
        probeStacks: true,
      },
    }
  }

  // 合并用户配置（只接受白名单字段，battleSpeed 深合并，speed 夹在 1~100；
  // 游戏调试面板滑条上限是 5，但 API 层 timeScale 未必夹取——实测若被游戏内部夹到 5，
  // 100 等效于游戏上限，无副作用）
  function normalizeConfig(raw) {
    var base = defaultConfig()
    if (!raw || typeof raw !== "object") return base
    if (typeof raw.enabled === "boolean") base.enabled = raw.enabled
    if (typeof raw.muteMusic === "boolean") base.muteMusic = raw.muteMusic
    if (typeof raw.muteSound === "boolean") base.muteSound = raw.muteSound
    if (typeof raw.disablePowerSave === "boolean")
      base.disablePowerSave = raw.disablePowerSave
    if (raw.battleSpeed && typeof raw.battleSpeed === "object") {
      var bs = raw.battleSpeed
      if (typeof bs.enabled === "boolean") base.battleSpeed.enabled = bs.enabled
      var n = Number(bs.speed)
      if (isFinite(n)) base.battleSpeed.speed = Math.min(100, Math.max(1, n))
      if (Array.isArray(bs.excludeModes))
        base.battleSpeed.excludeModes = bs.excludeModes.map(Number).filter(isFinite)
    }
    if (raw.nightmareRealSim && typeof raw.nightmareRealSim === "object") {
      var nrs = raw.nightmareRealSim
      if (typeof nrs.enabled === "boolean") base.nightmareRealSim.enabled = nrs.enabled
      if (typeof nrs.syntheticSwap === "boolean")
        base.nightmareRealSim.syntheticSwap = nrs.syntheticSwap
      if (typeof nrs.rerollSeed === "boolean") base.nightmareRealSim.rerollSeed = nrs.rerollSeed
      if (typeof nrs.enrichAttributes === "boolean")
        base.nightmareRealSim.enrichAttributes = nrs.enrichAttributes
      if (typeof nrs.safeRoomName === "string") base.nightmareRealSim.safeRoomName = nrs.safeRoomName
      if (typeof nrs.probeStacks === "boolean") base.nightmareRealSim.probeStacks = nrs.probeStacks
    }
    return base
  }

  function readConfig() {
    var raw = null
    try {
      raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null")
    } catch (e) {
      raw = null
    }
    var cfg = normalizeConfig(raw)
    // 🔴 2026-11-29 一次性迁移：旧 localStorage 存有 rerollSeed:true（当时用于看分布），
    // 重掷 seed → 演算结果与服务端真实结果不同（master 实测打输演算算赢）。
    // 无迁移标记的旧配置强制 rerollSeed:false 并写回；要重掷用 write 显式开。
    if (raw && raw.nightmareRealSim && raw.nightmareRealSim.rerollSeed === true && !raw.__seedMigrated) {
      cfg.rerollSeed = false
      try {
        var migrated = normalizeConfig(raw)
        migrated.rerollSeed = false
        migrated.__seedMigrated = true
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated))
        log("配置迁移：rerollSeed → false（演算结果与真实服务端一致）")
      } catch (e) {
        /* 迁移失败不拦启动 */
      }
    }
    if (PAGE_PARAMS.get("tweaks") === "off") {
      cfg.enabled = false
      log("URL 参数 tweaks=off，本次会话停用")
    }
    return cfg
  }

  function writeConfig(cfg) {
    var norm = normalizeConfig(cfg)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(norm))
    return norm
  }

  var cfg = readConfig()
  // 十殿真实战斗缓存（按 bossId 分桶，作为逐英雄属性库的数据源；模块级变量，不进 status）
  var nightmareCacheByBoss = {}
  // 逐英雄权威属性索引：heroId → { attribute, enchantMap, speed, redQuenchCnt, enchantGroupCnt, bossId }
  // 数据源 = 所有已缓存的真实战斗 leftTeam；同一英雄多场时最新覆盖。
  var nightmareHeroAttrIndex = {}
  var status = {
    engineHook: null, // { music, sound } 引擎 hook 安装结果
    moduleApplied: false,
    moduleApplyError: null,
    afkTimerStopped: false,
    battleSpeedActive: false,
    battleSpeedSets: 0,
    lastBattleSpeedAt: null,
    nightmareCachedBosses: [],
    nightmareAttrHeroes: 0,
    nightmareLastPullAt: 0,
    nightmareSwaps: 0,
    lastNightmareSwapAt: null,
    roomNameFixActive: false,
    roomNameFixPatched: 0,
    stackProbeActive: false,
    pdForceActive: false,
    pbFixActive: false,
  }

  // ---------- 安全访问游戏模块加载器 ----------

  function requireModule(name) {
    try {
      if (typeof window.__require !== "function") return null
      return window.__require(name) || null
    } catch (e) {
      return null
    }
  }

  // ---------- 1) 引擎级音频 hook（cc 加载后立即装，覆盖游戏早期 BGM） ----------

  function hookAudioEngine() {
    var result = { music: false, sound: false }
    try {
      var ae = window.cc && cc.audioEngine
      if (!ae) return result
      if (ae.__xyzwTweaksHooked) {
        result.music = !!ae.__xyzwTweaksHookedMusic
        result.sound = !!ae.__xyzwTweaksHookedSound
        return result
      }
      if (cfg.muteMusic && typeof ae.playMusic === "function") {
        var origPlayMusic = ae.playMusic
        ae.playMusic = function () {
          return -1
        }
        ae.__xyzwTweaksHookedMusic = true
        result.music = true
      }
      if (cfg.muteSound) {
        var soundFns = ["play", "playEffect", "play2d"]
        var hookedAny = false
        for (var i = 0; i < soundFns.length; i++) {
          var fn = soundFns[i]
          if (typeof ae[fn] !== "function") continue
          ae[fn] = function () {
            return -1
          }
          hookedAny = true
        }
        ae.__xyzwTweaksHookedSound = hookedAny
        result.sound = hookedAny
      }
      ae.__xyzwTweaksHooked = true
    } catch (e) {
      warn("引擎音频 hook 失败（忽略）:", e && e.message)
    }
    return result
  }

  // ---------- 2) 模块级应用（游戏 bundle 就绪后一次性） ----------

  function applyModuleLevel() {
    if (status.moduleApplied) return true
    var LS = requireModule("LocalStorage")
    if (!LS || !LS.instance) return false // 游戏模块未就绪，继续等
    try {
      // ① 音乐 / 音效开关（写官方存储；mute=false 时不动用户自己的设置）
      if (cfg.muteMusic) LS.instance.setBool("MUSIC_OPEN", false)
      if (cfg.muteSound) LS.instance.setBool("SOUND_OPEN", false)

      // 立即静音（不等 _onForeground 重读）
      var SM = requireModule("SoundManager")
      if (SM && SM.instance) {
        if (cfg.muteMusic && typeof SM.instance.setMusicVolume === "function")
          SM.instance.setMusicVolume(0)
        if (cfg.muteSound && typeof SM.instance.setEffectVolume === "function")
          SM.instance.setEffectVolume(0)
      }
      if (
        cfg.muteSound &&
        window.fgui &&
        fgui.UIConfig &&
        "isSoundOpen" in fgui.UIConfig
      ) {
        fgui.UIConfig.isSoundOpen = false
      }

      // ② 省电模式（屏保）→ 官方"永不"档
      if (cfg.disablePowerSave) {
        LS.instance.setNumber("AFK_GAP", 3)
        status.afkTimerStopped = disableAfkModule()
      }

      status.moduleApplied = true
      log(
        "模块级配置已应用:",
        JSON.stringify({
          muteMusic: cfg.muteMusic,
          muteSound: cfg.muteSound,
          disablePowerSave: cfg.disablePowerSave,
          afkTimerStopped: status.afkTimerStopped,
        }),
      )
      installBattleSpeedHook()
      installNightmareRoomNameFix()
      installPlaybackStackProbe()
      installPlaybackDiagnosticsForce()
      return true
    } catch (e) {
      status.moduleApplyError = e && e.message
      warn("模块级应用失败（将重试）:", e && e.message)
      return false
    }
  }

  // 省电模式禁用第 2 步：patch AFKModule 原型，startTiming/_onTiming 双双置空。
  // （AFKModule 类在 game bundle 内可直接 require；不依赖跨 bundle 的 data-index）
  function disableAfkModule() {
    try {
      var AFKModuleClass = requireModule("AFKModule")
      if (!AFKModuleClass || !AFKModuleClass.prototype) return false
      if (!AFKModuleClass.prototype.__xyzwTweaksDisabled) {
        AFKModuleClass.prototype.startTiming = function () {}
        AFKModuleClass.prototype._onTiming = function () {}
        AFKModuleClass.prototype.__xyzwTweaksDisabled = true
      }
      return true
    } catch (e) {
      warn("AFKModule 禁用失败（忽略）:", e && e.message)
      return false
    }
  }

  // ---------- 3.6) pkroom_create 房名改写（敏感词 200110 修复，2026-11-25 bin 实测） ----------
  // 定位：扫 data-index 各服务的函数源码，含 "pkroom_create" 字符串的即发送点（字符串常量
  // 不受混淆影响）；包装后把 args[0].roomName 改写为安全名。
  // 背景：官方默认房名 = <角色名>的队伍，角色名撞敏感词（如"皇帝"）→ 200110 → 内置模拟建房必失败。
  function installNightmareRoomNameFix() {
    if (status.roomNameFixActive) return true
    if (!cfg.nightmareRealSim.enabled) return false
    var safe = cfg.nightmareRealSim.safeRoomName
    if (!safe) return false
    var DI = requireModule("data-index")
    if (!DI || typeof DI !== "object") return false
    var patched = 0
    var found = []
    var holders = []
    Object.keys(DI).forEach(function (k) {
      var svc = DI[k]
      if (svc && (typeof svc === "object" || typeof svc === "function")) holders.push(svc)
      if (svc && svc.prototype) holders.push(svc.prototype)
    })
    holders.forEach(function (holder) {
      var keys
      try {
        keys = Object.getOwnPropertyNames(holder)
      } catch (e) {
        return
      }
      for (var i = 0; i < keys.length; i++) {
        var m = keys[i]
        if (m === "constructor") continue
        var desc
        try {
          desc = Object.getOwnPropertyDescriptor(holder, m)
        } catch (e2) {
          continue
        }
        if (!desc || typeof desc.value !== "function") continue
        var fn = desc.value
        if (fn.__xyzwRoomNameFix) {
          patched++
          continue
        }
        var src = ""
        try {
          src = Function.prototype.toString.call(fn)
        } catch (e3) {
          continue
        }
        if (src.indexOf("pkroom_create") < 0) continue
        var orig = fn
        var wrapped = function () {
          try {
            if (
              arguments.length > 0 &&
              arguments[0] &&
              typeof arguments[0] === "object" &&
              typeof arguments[0].roomName === "string" &&
              arguments[0].roomName !== safe
            ) {
              log(
                "pkroom_create 房名改写: " +
                  JSON.stringify(arguments[0].roomName) +
                  " → " +
                  JSON.stringify(safe),
              )
              arguments[0].roomName = safe
            }
          } catch (e) {
            /* 改写失败不拦截发送 */
          }
          return orig.apply(this, arguments)
        }
        wrapped.__xyzwRoomNameFix = true
        try {
          holder[m] = wrapped
        } catch (e4) {
          continue
        }
        found.push(m)
        patched++
      }
    })
    if (patched > 0) {
      status.roomNameFixActive = true
      status.roomNameFixPatched = patched
      log(
        "房名过滤修复已装: " +
          found.join(", ") +
          "（安全房名=" +
          JSON.stringify(safe) +
          "；角色名含敏感词的角色从此可用内置模拟）",
      )
      return true
    }
    return false
  }

  // ---------- 3.7) 回放引导诊断探针（probeStacks） ----------
  // console 出现 INSPECT_PLAYBACK / battle 创建 字样时打印调用栈，定位 TEST_REMOTE_MODULE 里
  // 的回放引导/决策函数（2026-11-25 RE 需要）。幂等，装一次；栈打给 console 供研究页捕获。
  function installPlaybackStackProbe() {
    if (status.stackProbeActive) return true
    if (!cfg.nightmareRealSim.enabled || !cfg.nightmareRealSim.probeStacks) return false
    try {
      var origLog = console.log
      console.log = function () {
        try {
          var s = ""
          for (var i = 0; i < arguments.length; i++) {
            var a = arguments[i]
            s += (i ? " " : "") + (typeof a === "string" ? a : JSON.stringify(a))
          }
          if (
            s.indexOf("INSPECT_PLAYBACK") >= 0 ||
            (s.indexOf("battle 创建") >= 0 && s.indexOf("runtime-tweaks") < 0)
          ) {
            origLog("[runtime-tweaks][stack]", s.slice(0, 160).replace(/\n/g, " "))
            origLog(
              "[runtime-tweaks][stack]\n" +
                String(new Error().stack)
                  .split("\n")
                  .slice(1, 14)
                  .join("\n"),
            )
          }
        } catch (e) {}
        return origLog.apply(this, arguments)
      }
      console.log.__xyzwStackProbe = true
      status.stackProbeActive = true
      log("回放引导诊断探针已装（probeStacks）")
      return true
    } catch (e) {
      warn("栈探针安装失败（忽略）:", e && e.message)
      return false
    }
  }

  // ---------- 3.8) PlaybackDiagnostics 开关强制开启 ----------
  // INSPECT_PLAYBACK 日志由该开关门控（PlatformManager.checkSwitch，按服下发——9721 服实测为关）。
  // 栈探针需要这些日志定位回放引导函数，故强制开。只影响日志量，不影响战斗逻辑。
  function installPlaybackDiagnosticsForce() {
    if (status.pdForceActive) return true
    try {
      var PM = requireModule("PlatformManager")
      var inst = PM && PM.instance
      if (!inst || typeof inst.checkSwitch !== "function") return false
      var orig = inst.checkSwitch
      if (orig.__xyzwPdForce) {
        status.pdForceActive = true
        return true
      }
      var wrapped = function () {
        try {
          if (arguments[0] === "PlaybackDiagnostics") return true
        } catch (e) {}
        return orig.apply(this, arguments)
      }
      wrapped.__xyzwPdForce = true
      try {
        inst.checkSwitch = wrapped
      } catch (e) {
        return false
      }
      status.pdForceActive = true
      log("PlaybackDiagnostics 诊断开关已强制开启（栈探针依赖，只增日志不影响战斗）")
      return true
    } catch (e) {
      return false
    }
  }

  // ---------- 3.10) 回放引导旁路（mode37 → Passthrough，RE 定稿 2026-11-27） ----------
  // test5 栈实锤：TRM 的 playback-helpers.restorePlaybackMemory 解析 memos 回放头
  // （buffers main/ft2/ft5），n.create 再按白名单 [1,3,4,14,32,33,39,40,41] 决策
  // Requested/Actual。合成帧（mode37、result=null 无 memos）→ restore 崩 → 空战场。
  // 补丁：包装 restorePlaybackMemory —— mode37 帧直接返回 null（跳过解析），白名单
  // 不含 37 → n.create 走 RequirePassthrough/Passthrough → 引擎本地实时演算并渲染。
  // 真实战斗（mode14 有 memos / mode37 真实挑战）不受影响（走原函数）。
  function installPlaybackPassthroughFix() {
    if (status.pbFixActive) return true
    var ph = requireModule("playback-helpers")
    if (!ph || typeof ph.restorePlaybackMemory !== "function") return false
    var orig = ph.restorePlaybackMemory
    if (orig.__xyzwPbFix) {
      status.pbFixActive = true
      return true
    }
    var wrapped = function () {
      try {
        var a0 = arguments[0]
        if (a0 && typeof a0 === "object" && Number(a0.mode) === 37) {
          log("restorePlaybackMemory 旁路：mode37 合成帧跳过回放解析 → Passthrough")
          return null
        }
      } catch (e) {}
      try {
        return orig.apply(this, arguments)
      } catch (e) {
        warn(
          "restorePlaybackMemory 异常已吞（交 Passthrough 分支）:",
          e && String(e && e.message).slice(0, 100),
        )
        return null
      }
    }
    wrapped.__xyzwPbFix = true
    try {
      ph.restorePlaybackMemory = wrapped
    } catch (e) {
      return false
    }
    status.pbFixActive = true
    log("回放引导旁路已装（playback-helpers.restorePlaybackMemory）")
    return true
  }

  // ---------- 4) PVE 战斗加速：hook battle launcher 类原型 ----------

  // v3 根因修复：v2 轮询访问 mf.BattleManager.instance —— GlobalEntityManager 的
  // _getInstance 首次访问会 addComponent 并同步跑 onLoad → init()，提前触发游戏的
  // BattleManager 初始化（CHECK_SWITCH/initialize 依赖登录态），打乱游戏时序 →
  // 切号 deinitialize 置 null 后重建链路失效 → PAUSE_BATTLE 读 null 崩溃。
  // v3 改 hook 类原型（launcher-client / launcher-server 两模块都在 game bundle 内，
  // require 类本身不实例化），完全不触碰 BattleManager.instance。

  function shouldSpeedMode(mode, excludeModes) {
    if (mode == null) return true
    for (var i = 0; i < excludeModes.length; i++)
      if (Number(excludeModes[i]) === Number(mode)) return false
    return true
  }

  // ---------- 3.5) 十殿模拟战斗 → 真实战斗数据替换（nightmareRealSim） ----------

  // 深克隆（保留原型链）：battleData 是类型化实例（options.getExt 等方法的宿主），
  // 克隆必须 Object.create(proto) 保方法，Map/Set 保实例（2026-11-24，与 模拟对战.js Utils.deepClone 同策略）。
  function deepClonePreserveProto(value, cache) {
    if (value === null || typeof value !== "object") return value
    if (!cache) cache = new WeakMap()
    if (cache.has(value)) return cache.get(value)
    if (value instanceof Date) return new Date(value.getTime())
    if (value instanceof RegExp) return new RegExp(value.source, value.flags)
    if (typeof Map === "function" && value instanceof Map) {
      var cloneMap = new Map()
      cache.set(value, cloneMap)
      value.forEach(function (mv, mk) {
        cloneMap.set(deepClonePreserveProto(mk, cache), deepClonePreserveProto(mv, cache))
      })
      return cloneMap
    }
    if (typeof Set === "function" && value instanceof Set) {
      var cloneSet = new Set()
      cache.set(value, cloneSet)
      value.forEach(function (sv) {
        cloneSet.add(deepClonePreserveProto(sv, cache))
      })
      return cloneSet
    }
    if (Array.isArray(value)) {
      var arr = new Array(value.length)
      cache.set(value, arr)
      for (var i = 0; i < value.length; i++) arr[i] = deepClonePreserveProto(value[i], cache)
      return arr
    }
    var proto = Object.getPrototypeOf(value)
    var clone = proto === Object.prototype || proto === null ? {} : Object.create(proto)
    cache.set(value, clone)
    var keys = Object.keys(value)
    for (var k = 0; k < keys.length; k++) {
      clone[keys[k]] = deepClonePreserveProto(value[keys[k]], cache)
    }
    return clone
  }

  // team 字段兼容三种形态：Map / 数组 / 普通对象（抓包实证 "0".."4" 键；类型化实例为 Map）
  function teamEntriesOf(team) {
    var entries = []
    if (!team) return entries
    if (typeof Map === "function" && team instanceof Map) {
      team.forEach(function (v) {
        entries.push(v)
      })
    } else if (Array.isArray(team)) {
      entries = team
    } else {
      var keys = Object.keys(team)
      for (var i = 0; i < keys.length; i++) entries.push(team[keys[i]])
    }
    return entries
  }

  // 命中判定：mode=14 且 rightTeam 全是十殿占位怪（type=1，level 以 331 开头或 id 在 10001~1009999 段）。
  // 普通 PK 房对手是真人队伍（type=0 带真实数值），不会误伤。
  function isNightmareSimBattle(bd) {
    if (!bd || typeof bd !== "object") return false
    if (Number(bd.mode) !== 14) return false
    var entries = teamEntriesOf(bd.rightTeam && bd.rightTeam.team)
    if (!entries.length) return false
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i]
      if (!e || typeof e !== "object") continue
      if (Number(e.type) !== 1) continue
      var lv = String(e.level == null ? "" : e.level)
      if (lv.indexOf("331") === 0) return true
      var id = Number(e.id)
      if (isFinite(id) && id >= 10001 && id <= 1009999) return true
    }
    return false
  }

  // bossId 从 level 编码解析："331" + 3位boss号 (+ 可选波次位)：3310011→1、3310021→2、331001→1
  function extractNightmareBossId(bd) {
    try {
      var entries = teamEntriesOf(bd && bd.rightTeam && bd.rightTeam.team)
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i]
        if (!e || typeof e !== "object") continue
        var lv = String(e.level == null ? "" : e.level)
        if (lv.indexOf("331") === 0 && lv.length >= 6) {
          var boss = Number(lv.slice(3, 6))
          if (isFinite(boss) && boss > 0) return boss
        }
      }
    } catch (e) {
      /* 解析失败不影响主流程 */
    }
    return null
  }

  // 把真实战斗 leftTeam 的逐英雄属性入索引（attribute/enchantMap/speed/quench 跨玩法共享，最新优先）
  function indexRealBattleHeroes(source, battleData) {
    var entries = teamEntriesOf(battleData && battleData.leftTeam && battleData.leftTeam.team)
    var now = new Date().toISOString()
    var added = 0
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i]
      if (!e || typeof e !== "object") continue
      var hid = Number(e.id)
      if (!isFinite(hid) || hid <= 0) continue
      added += nightmareHeroAttrIndex[hid] ? 0 : 1
      nightmareHeroAttrIndex[hid] = {
        attribute: e.attribute,
        enchantMap: e.enchantMap,
        speed: e.speed,
        redQuenchCnt: e.redQuenchCnt,
        enchantGroupCnt: e.enchantGroupCnt,
        source: source,
        capturedAt: now,
      }
    }
    return added
  }

  // 无 mode 的战斗帧是否带权威属性（挂机推关 Fight_StartLevelResp 特征：
  // leftTeam 条目 attribute 非空 + speed>0；mode14/PKRoom 链路恒为空，不会误收）
  function hasAuthoritativeLeftTeam(bd) {
    var entries = teamEntriesOf(bd && bd.leftTeam && bd.leftTeam.team)
    if (!entries.length) return false
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i]
      if (!e || typeof e !== "object") continue
      var attr = e.attribute
      var attrSize = 0
      try {
        if (typeof Map === "function" && attr instanceof Map) attrSize = attr.size
        else if (attr && typeof attr === "object") attrSize = Object.keys(attr).length
      } catch (err) {
        attrSize = 0
      }
      if (attrSize > 0 && Number(e.speed) > 0) return true
    }
    return false
  }

  // 合成 mode37 战斗帧：以官方模拟战斗的 battleData 为基底（队伍/目标关 boss 都是用户要的），
  // mode 14→37 + id 换新 + reroll seed + result 清空，再按 heroId 回填真实属性。
  // 客户端引擎的 mode37 规则完整存在（真实战斗就是本地 Passthrough 跑的），boss 数值由
  // 本地怪物表按占位怪 id+level 解析（真实战斗同机制），因此无需任何真实战斗缓存即可合成。
  // Map 归一化：引擎的属性组件对 attribute/enchantMap 调 .forEach（要求 Map）。
  // PKRoom 类型化数据的字段形态与 NMExt 不同（可能是普通对象）→ 合成时统一转 Map。
  // key 用数字（对齐 BON int-key 约定）；已是 Map 则原样返回。
  function toAttrMap(v) {
    if (typeof Map === "function" && v instanceof Map) return v
    var m = new Map()
    if (v && typeof v === "object") {
      var keys = Object.keys(v)
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i]
        var nk = isFinite(Number(k)) ? Number(k) : k
        m.set(nk, v[k])
      }
    }
    return m
  }

  function buildNightmareSyntheticBattle(simBd) {
    var clone = deepClonePreserveProto(simBd)
    try {
      clone.mode = 37
      clone.id = Date.now() * 1000 + Math.floor(Math.random() * 1000)
    } catch (e) {
      /* 改写失败则放行原帧 */
    }
    if (cfg.nightmareRealSim.rerollSeed) {
      try {
        clone.randomSeed = Math.floor(Math.random() * 9000) + 1000
      } catch (e) {
        /* 忽略 */
      }
    }
    try {
      // 🔴 2026-11-27 RE 定稿（TRM 反混淆后读 SceneCreateHelper.create + ServerBattleLauncher._create）：
      // ① 回放模式由 battleData.result.memoMode 决定（UsePlaybackMode：
      //    AutoRecord=0/RequireReplay=1/RequireRecord=2/RequirePassthrough=3）。
      //    旧写法 result=null → SceneCreateHelper 读 i.memoMode 直接 TypeError → create 中止 → 空战场。
      // ② ServerBattleLauncher._create 还读 battleData.result.statistic（Map，皮肤/宠物大招预加载）——
      //    缺失 → undefined.get(...) → unhandledrejection（test9 实证）。
      // 正解：result={memoMode:3, statistic:空 Map} → Passthrough 分支 + 预加载空集 → 引擎本地实时演算渲染。
      clone.result = { memoMode: 3, statistic: new Map() } // RequirePassthrough + 空 statistic
    } catch (e) {
      /* 忽略 */
    }
    var enrichStat = { enriched: 0, total: 0 }
    if (cfg.nightmareRealSim.enrichAttributes) {
      enrichStat = enrichSyntheticLeftTeam(clone.leftTeam)
    }
    // Map 归一化（test8：引擎 this[x].attribute.forEach 要求 Map，普通对象 → TypeError）
    try {
      var teamHolders = [clone.leftTeam, clone.rightTeam]
      for (var hi = 0; hi < teamHolders.length; hi++) {
        var holder = teamHolders[hi]
        if (!holder) continue
        var entries = teamEntriesOf(holder.team)
        for (var ei = 0; ei < entries.length; ei++) {
          var te = entries[ei]
          if (!te || typeof te !== "object") continue
          if ("attribute" in te) te.attribute = toAttrMap(te.attribute)
          if ("enchantMap" in te) te.enchantMap = toAttrMap(te.enchantMap)
          if ("quenchInfoMap" in te) te.quenchInfoMap = toAttrMap(te.quenchInfoMap)
        }
      }
    } catch (e) {
      /* 归一化失败不拦战斗 */
    }
    return { battleData: clone, enrichStat: enrichStat }
  }

  // 按 heroId 从真实属性索引回填合成队伍（打过的英雄=权威 attribute/speed/enchantMap）
  function enrichSyntheticLeftTeam(leftTeam) {
    var stat = { enriched: 0, total: 0 }
    var entries = teamEntriesOf(leftTeam && leftTeam.team)
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i]
      if (!e || typeof e !== "object") continue
      stat.total++
      var hid = Number(e.id)
      var idx = isFinite(hid) && hid > 0 ? nightmareHeroAttrIndex[hid] : null
      if (!idx) continue
      try {
        e.attribute = deepClonePreserveProto(idx.attribute)
        e.enchantMap = deepClonePreserveProto(idx.enchantMap)
        e.speed = idx.speed
        e.redQuenchCnt = idx.redQuenchCnt
        e.enchantGroupCnt = idx.enchantGroupCnt
        stat.enriched++
      } catch (err) {
        /* 单英雄回填失败不影响其余 */
      }
    }
    return stat
  }

  function cachedBossList() {
    return Object.keys(nightmareCacheByBoss)
      .map(function (k) {
        var e = nightmareCacheByBoss[k]
        return {
          bossId: e.bossId,
          seed: e.seed,
          cachedAt: e.cachedAt,
          battleId: e.id,
        }
      })
      .sort(function (a, b) {
        return (a.bossId || 0) - (b.bossId || 0)
      })
  }

  // 主动拉取权威属性：直接调 FightService.startLevel({})（与挂机推关同一调用，空请求体读当前关）。
  // 响应 leftTeam 带全套权威属性；游戏自身流程会跑完这场推关（与自动循环等价，仅提前）。
  // 节流 3s：防连点；失败静默（未登录/模块未就绪），被动推关循环兜底。
  var PULL_THROTTLE_MS = 3000
  function pullAuthoritativeAttributes(reason) {
    if (!cfg.nightmareRealSim.enabled) return
    var now = Date.now()
    if (now - status.nightmareLastPullAt < PULL_THROTTLE_MS) return
    status.nightmareLastPullAt = now
    try {
      var dataIndex = requireModule("data-index")
      var FS = dataIndex && dataIndex.FightService
      if (!FS || typeof FS.startLevel !== "function") return
      var p = FS.startLevel({})
      if (!p || typeof p.then !== "function") return
      p.then(
        function (resp) {
          try {
            var data = resp
            if (data && data._rawData) data = data._rawData
            else if (data && data.rawData) data = data.rawData
            else if (data && typeof data.getData === "function") data = data.getData()
            var bd = data && data.battleData
            if (!bd || !hasAuthoritativeLeftTeam(bd)) return
            var added = indexRealBattleHeroes("pull:" + reason, bd)
            status.nightmareAttrHeroes = Object.keys(nightmareHeroAttrIndex).length
            log(
              "主动拉取权威属性完成(" +
                reason +
                ")：属性库 " +
                status.nightmareAttrHeroes +
                " 将" +
                (added > 0 ? "（+" + added + " 新）" : ""),
            )
          } catch (e) {
            /* 提取失败不影响主流程 */
          }
        },
        function () {
          /* startLevel 失败（未登录/推关不可用）静默，被动循环兜底 */
        },
      )
    } catch (e) {
      /* 模块未就绪静默跳过 */
    }
  }

  // createBattle 拦截桩入口：
  //   无 mode 帧带权威属性（挂机推关等）→ 纯属性库收割；
  //   mode=37 → 缓存真实数据 + 建属性索引；mode=14 十殿房 → 合成 mode37。
  // 放在 timeScale 处理之前：合成后的 mode37 一样吃加速逻辑。
  function handleNightmareBattle(opts) {
    if (!cfg.nightmareRealSim.enabled) return
    var bd = opts && opts.battleData
    if (!bd || typeof bd !== "object") return
    // 冷库预热：本会话第一场战斗就主动拉一次，模拟战斗开打前属性库已就绪
    if (cfg.nightmareRealSim.syntheticSwap && Object.keys(nightmareHeroAttrIndex).length === 0) {
      pullAuthoritativeAttributes("prewarm")
    }
    var mode = Number(bd.mode)
    if (!isFinite(mode)) {
      // 挂机推关等无 mode 真实战斗：响应 leftTeam 带全套权威属性（与十殿真实战斗同源同值，
      // 抓包实证 2026-11-24），被动收割进属性库，零成本零打扰。只在有新英雄入库时打日志。
      if (!hasAuthoritativeLeftTeam(bd)) return
      var addedPush = indexRealBattleHeroes("push", bd)
      if (addedPush > 0) {
        status.nightmareAttrHeroes = Object.keys(nightmareHeroAttrIndex).length
        log(
          "十殿属性库：从无 mode 真实战斗(推关等)收割 " +
            addedPush +
            " 名新英雄权威属性（库 " +
            status.nightmareAttrHeroes +
            " 将）",
        )
      }
      return
    }
    if (mode === 37) {
      // 同一场战斗可能经 client/server 两个 launcher 各创建一次：按 id 去重
      var bid = bd.id != null ? String(bd.id) : ""
      var bossId = extractNightmareBossId(bd)
      var cacheKey = bossId != null ? String(bossId) : "unknown"
      var existed = nightmareCacheByBoss[cacheKey]
      if (existed && existed.id === bid) return
      nightmareCacheByBoss[cacheKey] = {
        battleData: deepClonePreserveProto(bd),
        id: bid,
        bossId: bossId,
        seed: bd.randomSeed,
        cachedAt: new Date().toISOString(),
      }
      indexRealBattleHeroes(bossId != null ? "boss" + bossId : "unknown", bd)
      status.nightmareCachedBosses = cachedBossList()
      status.nightmareAttrHeroes = Object.keys(nightmareHeroAttrIndex).length
      log(
        "十殿真实战斗已缓存: bossId=" +
          bossId +
          " seed=" +
          bd.randomSeed +
          " id=" +
          bid +
          "（属性库 " +
          status.nightmareAttrHeroes +
          " 将）",
      )
      return
    }
    if (mode === 14 && isNightmareSimBattle(bd)) {
      // 🔴 mode37 合成改写默认关闭：PKRoom 场景由 memos 回放驱动，改写清 result/memos
      // → 回放头解析静默失败 → 空战场（2026-11-25 failed 抓包实证）。默认放行官方 mode14 回放。
      if (!cfg.nightmareRealSim.syntheticSwap) return
      var targetBoss = extractNightmareBossId(bd)
      var synth = buildNightmareSyntheticBattle(bd)
      opts.battleData = synth.battleData
      status.nightmareSwaps++
      status.lastNightmareSwapAt = new Date().toISOString()
      // master 2026-11-25：英雄配置会变（装备/洗练等），每次模拟都主动拉一次，
      // 确保下一场用最新配置（本场用的是上次拉取的数据；3s 节流防连点）
      pullAuthoritativeAttributes("sim")
      log(
        "十殿模拟战斗(boss " +
          targetBoss +
          ") → 已合成 mode37 真实规则战斗（seed=" +
          synth.battleData.randomSeed +
          "，属性增强 " +
          synth.enrichStat.enriched +
          "/" +
          synth.enrichStat.total +
          " 将" +
          (synth.enrichStat.enriched < synth.enrichStat.total
            ? "；未覆盖英雄无权威属性，可真打一次或换其上推关阵容补全"
            : "") +
          "）",
      )
    }
  }

  // 🔴 2026-11-29 模拟战斗跳过按钮挂接：轮询找 btnIgnore（战斗 UI 出现较晚），
  // 挂 fui_click → timeManager 500 倍快进。__xyzwSkipBattle 标记去重（换场重挂）。
  function installNightmareSkipHook(battle) {
    if (typeof window.fgui === "undefined") return
    var tries = 0
    var timer = setInterval(function () {
      tries++
      if (tries > 80) {
        clearInterval(timer)
        return
      }
      try {
        var gr = window.fgui.GRoot.inst
        if (!gr) return
        var btn = null
        var find = function (c, d) {
          if (btn) return
          if (c && c instanceof window.fgui.GButton && c.name === "btnIgnore" && c.visible) {
            btn = c
            return
          }
          if (c && c.numChildren && d < 16) {
            for (var z = 0; z < c.numChildren; z++) find(c.getChildAt(z), d + 1)
          }
        }
        for (var z = 0; z < gr.numChildren; z++) find(gr.getChildAt(z), 0)
        if (!btn) return
        if (btn.__xyzwSkipBattle === battle) {
          clearInterval(timer)
          return
        }
        btn.__xyzwSkipBattle = battle
        btn._node.on("fui_click", function () {
          try {
            var tm = battle.timeManager
            if (tm) {
              tm.tickInterval =
                ((Number(tm.tickInterval) || 0.03125) * Number(tm.timeScale || 1)) / 500
              tm.timeScale = 500
              tm.tickCompensateSpeed = 500
              log("模拟战斗跳过：500 倍速快进结算")
            }
          } catch (e) {}
        })
        clearInterval(timer)
        log("模拟战斗跳过按钮已挂接（btnIgnore）")
      } catch (e) {
        /* 轮询异常下一轮再试 */
      }
    }, 500)
  }

  function hookBattleLauncherClass(ClassRef, label, speed, excludeModes) {
    if (!ClassRef || !ClassRef.prototype) return false
    var proto = ClassRef.prototype
    if (proto.__xyzwTweaksHooked) return true
    var hooked = false
    for (var i = 0; i < 2; i++) {
      var fn = i === 0 ? "createBattle" : "createBattleById"
      var origFn = proto[fn] // 沿原型链解析（含父类方法）
      if (typeof origFn !== "function") continue
      ;(function (fnName, orig) {
        proto[fnName] = function () {
          try {
            var opts = arguments[0]
            if (opts && typeof opts === "object") {
              // nightmareRealSim：mode37 缓存 / mode14 十殿房整帧替换（先于加速，替换后的数据一样吃 timeScale）
              handleNightmareBattle(opts)
              if ("timeScale" in opts) {
                var bd = opts.battleData || {}
                var mode = bd.mode
                if (shouldSpeedMode(mode, excludeModes)) {
                log(
                  "battle 创建[" +
                    label +
                    "]: mode=" +
                    mode +
                    " id=" +
                    bd.id +
                    " timeScale " +
                    opts.timeScale +
                    " -> " +
                    speed,
                )
                opts.timeScale = speed
                status.battleSpeedSets++
                status.lastBattleSpeedAt = new Date().toISOString()
              } else {
                log(
                  "battle 创建[" +
                    label +
                    "]（mode=" +
                    mode +
                    " 在排除列表，保持 x" +
                    opts.timeScale +
                    "）",
                )
              }
              }
            }
          } catch (e) {
            /* 参数改写失败不拦截创建 */
          }
          var result = orig.apply(this, arguments)
          try {
            // 🔴 合成战斗自动 resume（test10 实锤：官方流程 battleStart 后有 c_battleResume
            // 才开演；合成 passthrough 战斗无人 resume → 永远暂停 → 空战场）。
            // 600ms/2000ms 双保险，resume 对运行中的战斗是 no-op（幂等）。
            var rbd = result && result.options && result.options.battleData
            if (rbd && Number(rbd.mode) === 37 && typeof result.resume === "function") {
              var delays = [600, 2000]
              for (var di = 0; di < delays.length; di++) {
                ;(function (battle, d) {
                  setTimeout(function () {
                    try {
                      // 🔴 2026-11-29 空战场根因修复（run83-100 实锤链）：
                      // 真实流程 startBattle 由 launcher-client UI 层调用（引擎 bundle 内无调用点）；
                      // 合成 passthrough 战斗无人调 → stateMachine 恒 None → CompGameStart 永不添加
                      // → SystemBattleStart._createActors（遍历 sortMembers 建 hero）不触发
                      // → BattleEnterSignal 永不 dispatch → 空战场 + curRound 恒 0。
                      // startBattle → changeState(Start) → CompGameStart → 建 hero → Enter → 推进。
                      // world-common 的 startBattle 只在 state===None 时 changeState，幂等安全。
                      try {
                        var sm = battle.sceneEntity && battle.sceneEntity.stateMachine
                        if (sm && typeof battle.startBattle === "function") {
                          battle.startBattle()
                          log("合成战斗已自动 startBattle（hero 创建触发）")
                        } else {
                          log(
                            "合成战斗 startBattle 跳过：sceneEntity=" +
                              !!battle.sceneEntity +
                              " stateMachine=" +
                              !!sm +
                              " startBattleFn=" +
                              typeof battle.startBattle +
                              " ctor=" +
                              (battle.constructor && battle.constructor.name),
                          )
                        }
                      } catch (e3) {
                        log("合成战斗 startBattle 异常：" + (e3 && e3.message))
                      }
                      battle.resume()
                      // 🔴 2026-11-29 模拟战斗倍速（master 定稿：模拟=星级挑战的模拟，
                      // 用于研究过程要看清 → 2 倍速；100 倍是周常任务真实战斗的效率档，
                      // 不适用于模拟）。launcher hook 设的 opts.timeScale 不会传导到
                      // timeManager（实测恒 1），必须直改 timeManager 三参数：
                      // timeScale 驱动动画演出 + tickInterval 驱动逻辑 tick。
                      // act104 实测同机制 x100 → 12 秒推 9 回合打完全场。
                      try {
                        var tm = battle.timeManager
                        var simSpeed = Number(cfg.nightmareRealSim.simTimeScale) || 2
                        if (tm && simSpeed > 1 && Number(tm.timeScale) !== simSpeed) {
                          tm.tickInterval = (Number(tm.tickInterval) || 0.03125) * Number(tm.timeScale || 1) / simSpeed
                          tm.timeScale = simSpeed
                          tm.tickCompensateSpeed = simSpeed
                          log("模拟战斗已设 " + simSpeed + " 倍速（timeManager）")
                        }
                      } catch (e4) {}
                      log("合成战斗已自动 resume（+" + d + "ms）")
                    } catch (e2) {}
                  }, d)
                })(result, delays[di])
              }
            }
            // 🔴 跳过按钮挂接（master 2026-11-29：模拟战斗跳过无效）。btnIgnore 的官方
            // handler 走 quickBattle → timeScale 通道对本战斗不可靠；这里直挂 fui_click
            // → timeManager 500 倍快进（QUICK_TIME_SCALE 同款值），1-2 秒演算完出结算。
            // 轮询挂接（战斗 UI 稍后出现），同一按钮换场时重挂（handler 引用当次 battle）。
            try {
              installNightmareSkipHook(result)
            } catch (e5) {}
            if (
              result &&
              typeof result === "object" &&
              "timeScale" in result &&
              result.timeScale !== speed &&
              !(rbd && Number(rbd.mode) === 37)
            ) {
              result.timeScale = speed
            }
          } catch (e) {
            /* 忽略 */
          }
          return result
        }
        hooked = true
      })(fn, origFn)
    }
    proto.__xyzwTweaksHooked = hooked
    return hooked
  }

  function installBattleSpeedHook() {
    if (status.battleSpeedActive || !cfg.battleSpeed.enabled) return
    if (typeof window.__require !== "function") return
    var speed = cfg.battleSpeed.speed
    var excludeModes = cfg.battleSpeed.excludeModes
    var client = requireModule("launcher-client")
    var server = requireModule("launcher-server")
    if (!client && !server) return // game bundle 未就绪，等下轮
    var hooked =
      hookBattleLauncherClass(client && client.ClientBattleLauncher, "client", speed, excludeModes) |
      hookBattleLauncherClass(server && server.ServerBattleLauncher, "server", speed, excludeModes)
    if (hooked) {
      status.battleSpeedActive = true
      log("战斗加速已生效（hook launcher 类原型，x" + speed + "）")
    } else {
      warn("launcher 类缺少 createBattle 方法，战斗加速未安装", {
        client: !!client,
        server: !!server,
      })
    }
  }

  // ---------- 3.9) __require 记录器（RE 侦察） ----------
  // 记录所有成功 require 的真实模块名 → 摸清运行时模块图（PlatformManager/网络模块等
  // 的真名都是混淆态，静态分析对不上）。唯一名字打一次，控制台可见。
  var requireLoggerInstalled = false
  var requireNamesSeen = {}
  function installRequireLogger() {
    if (requireLoggerInstalled) return true
    if (typeof window.__require !== "function") return false
    try {
      var origReq = window.__require
      if (origReq.__xyzwReqLogger) {
        requireLoggerInstalled = true
        return true
      }
      var wrapped = function (name) {
        try {
          if (typeof name === "string") {
            var st = requireNamesSeen[name]
            if (!st) {
              requireNamesSeen[name] = "pending"
              try {
                var v = origReq.apply(this, arguments)
                requireNamesSeen[name] = "ok"
                log("[require] " + name + " → ok")
                return v
              } catch (err) {
                requireNamesSeen[name] = "nf"
                log("[require] " + name + " → NOT FOUND")
                throw err
              }
            } else if (st === "nf" || st === "pending") {
              // 已知失败的名字（registry 后到会变成功）：静默重试，成功瞬间补记
              var v2 = origReq.apply(this, arguments)
              if (v2) {
                requireNamesSeen[name] = "ok-late"
                log("[require] " + name + " → ok（registry 后到）")
              }
              return v2
            }
          }
        } catch (e) {}
        return origReq.apply(this, arguments)
      }
      // 透传 loader 自身的属性
      for (var k in origReq) {
        try {
          wrapped[k] = origReq[k]
        } catch (e2) {}
      }
      wrapped.__xyzwReqLogger = true
      window.__require = wrapped
      requireLoggerInstalled = true
      log("__require 记录器已装（RE 侦察）")
      return true
    } catch (e) {
      return false
    }
  }

  // ---------- 宿主 API ----------

  window.__xyzwGameTweaks = {
    version: VERSION,
    read: function () {
      return JSON.parse(JSON.stringify(cfg))
    },
    write: function (next) {
      cfg = writeConfig(next)
      // 重装引擎 hook 的开/关不好回滚（幂等钩子），改完建议重载窗口
      log("配置已写入，建议重载窗口生效:", JSON.stringify(cfg))
      return this.read()
    },
    applyNow: function () {
      return applyModuleLevel()
    },
    status: status,
    // 十殿合成状态摘要（nightmareRealSim 调试用）
    nightmareStatus: function () {
      return {
        enabled: cfg.nightmareRealSim.enabled,
        syntheticSwap: cfg.nightmareRealSim.syntheticSwap,
        rerollSeed: cfg.nightmareRealSim.rerollSeed,
        enrichAttributes: cfg.nightmareRealSim.enrichAttributes,
        cachedBosses: status.nightmareCachedBosses || [],
        attrHeroes: Object.keys(nightmareHeroAttrIndex).length,
        roomNameFix: {
          active: status.roomNameFixActive,
          patched: status.roomNameFixPatched,
          safeName: cfg.nightmareRealSim.safeRoomName,
        },
        swaps: status.nightmareSwaps,
        lastSwapAt: status.lastNightmareSwapAt,
      }
    },
    // 测试钩子（纯函数）
    _internal: {
      normalizeConfig: normalizeConfig,
      shouldSpeedMode: shouldSpeedMode,
      defaultConfig: defaultConfig,
      deepClonePreserveProto: deepClonePreserveProto,
      isNightmareSimBattle: isNightmareSimBattle,
      extractNightmareBossId: extractNightmareBossId,
      installNightmareRoomNameFix: installNightmareRoomNameFix,
      setPullThrottleMs: function (ms) {
        PULL_THROTTLE_MS = Number(ms) || 0
      },
      pullAuthoritativeAttributes: pullAuthoritativeAttributes,
    },
  }

  // ---------- 启动 ----------

  if (!cfg.enabled) {
    log("enabled=false，本次不注入任何行为")
    return
  }

  status.engineHook = hookAudioEngine()
  if (status.engineHook.music || status.engineHook.sound) {
    log(
      "引擎音频 hook 已装:",
      JSON.stringify({ music: status.engineHook.music, sound: status.engineHook.sound }),
    )
  }

  // 游戏模块就绪轮询（game bundle 异步 eval，__require 出现即全部模块可用）
  var polls = 0
  var timer = setInterval(function () {
    polls++
    if (applyModuleLevel()) {
      clearInterval(timer)
      return
    }
    if (polls >= MODULE_POLL_MAX) {
      clearInterval(timer)
      warn("等待游戏模块超时（60s），模块级配置未应用；引擎 hook 仍有效")
    }
  }, MODULE_POLL_INTERVAL)

  // launcher 类原型 hook：与 BattleManager.instance 完全解耦（v3），模块就绪即装；
  // 保留轮询兜底防模块 eval 顺序意外
  if (cfg.battleSpeed.enabled) {
    var bfPolls = 0
    var bfTimer = setInterval(function () {
      bfPolls++
      installBattleSpeedHook()
      if (status.battleSpeedActive || bfPolls >= MODULE_POLL_MAX) {
        clearInterval(bfTimer)
        if (!status.battleSpeedActive)
          warn("战斗加速 hook 安装超时（60s）——launcher 模块未就绪")
      }
    }, MODULE_POLL_INTERVAL)
  }

  // 房名过滤修复轮询（data-index 就绪即装；成功或超时即停）
  if (cfg.nightmareRealSim.enabled && cfg.nightmareRealSim.safeRoomName) {
    var rnPolls = 0
    var rnTimer = setInterval(function () {
      rnPolls++
      var ok = installNightmareRoomNameFix()
      if (ok || rnPolls >= MODULE_POLL_MAX) {
        clearInterval(rnTimer)
        if (!status.roomNameFixActive)
          warn(
            "房名过滤修复安装超时（60s）——data-index 里未找到 pkroom_create 发送点；模拟战斗建房若报 200110 请反馈日志",
          )
      }
    }, MODULE_POLL_INTERVAL)
  }

  // RE 侦察：require 记录器 + 栈探针 + 回放旁路（不依赖 LocalStorage/游戏模块，独立装载）
  var rePolls = 0
  var reTimer = setInterval(function () {
    rePolls++
    var a = installRequireLogger()
    var b = installPlaybackStackProbe()
    var c = installPlaybackPassthroughFix()
    if (a && b && c) {
      clearInterval(reTimer)
    } else if (rePolls >= MODULE_POLL_MAX * 12) {
      clearInterval(reTimer)
      warn(
        "RE 侦察装载未完成（require记录器=" +
          a +
          "，栈探针=" +
          b +
          "，回放旁路=" +
          c +
          "）",
      )
    }
  }, MODULE_POLL_INTERVAL)

  // PlaybackDiagnostics 强开轮询（PlatformManager 就绪即装；成功或超时即停）
  if (cfg.nightmareRealSim.enabled && cfg.nightmareRealSim.probeStacks) {
    var pdPolls = 0
    var pdTimer = setInterval(function () {
      pdPolls++
      var ok = installPlaybackDiagnosticsForce()
      if (ok || pdPolls >= MODULE_POLL_MAX) {
        clearInterval(pdTimer)
        if (!status.pdForceActive)
          warn("PlaybackDiagnostics 强开超时（60s）——PlatformManager 模块未找到")
      }
    }, MODULE_POLL_INTERVAL)
  }

  log("已加载 v" + VERSION, JSON.stringify(cfg))
})()

/**
 * XYZW WebSocket 客户端
 * 基于 readable-xyzw-ws.js 重构，适配本项目架构
 */

import { $CacheManager } from "@/stores/cache";
import { bonProtocol, g_utils } from "./bonProtocol.js";
import { wsLogger, gameLogger } from "./logger.js";

/**
 * 错误码映射表与错误信封解析见 ./protocolError.js
 * （抽出去是为了让 node 测试能直接覆盖，本文件依赖 @/ 别名无法被测试导入）
 */
import { createServerError } from "./protocolError.js";

// 事件节流定义表，根据实际需要调整命令和节流时间
const CmdDebounceMap = {
  role_getroleinfo: 1000,
  system_claimhangupreward: 1000,
  system_getdatabundlever: 1000,
};

/** 为日志生成安全的 body 预览，避免控制台再次解析原始对象 */
const formatBodyForLog = (body) => {
  if (!body) return "";

  if (body instanceof Uint8Array) {
    return `[BON:${body.length}b]`;
  }

  if (Array.isArray(body)) {
    return `[Array:${body.length}]`;
  }

  if (typeof body === "object") {
    const isNumericObject = Object.keys(body).every(
      (key) => !Number.isNaN(parseInt(key)),
    );
    if (isNumericObject) {
      return `[BON:Object:${Object.keys(body).length}]`;
    }
    try {
      return JSON.stringify(body);
    } catch {
      return "[Object]";
    }
  }

  return String(body);
};

/**
 * 命令注册器：保存每个 cmd 的默认体，发送时与 params 合并
 */
export class CommandRegistry {
  constructor(encoder, enc) {
    this.encoder = encoder;
    this.enc = enc;
    this.commands = new Map();
  }

  /** 注册命令 */
  register(cmd, defaultBody = {}, options = {}) {
    this.commands.set(cmd, (ack = 0, seq = 0, params = {}) => ({
      cmd,
      ack,
      seq,
      time: Date.now(),
      body: options.rawBody
        ? { ...defaultBody, ...params }
        : this.encoder?.bon?.encode
          ? this.encoder.bon.encode({ ...defaultBody, ...params })
          : { ...defaultBody, ...params },
    }));
    return this;
  }

  /** 特例：系统心跳的 ack 用的是 "_sys/ack" */
  registerHeartbeat() {
    this.commands.set("heart_beat", (ack, seq) => ({
      cmd: "_sys/ack",
      ack,
      seq,
      time: Date.now(),
      body: {},
    }));
    return this;
  }

  /** 生成最终可发送的二进制 */
  encodePacket(raw) {
    if (this.encoder?.encode && this.enc) {
      // 使用加密编码
      return this.encoder.encode(raw, this.enc);
    } else {
      // 降级到JSON字符串
      return JSON.stringify(raw);
    }
  }

  /** 构造报文 */
  build(cmd, ack, seq, params) {
    const fn = this.commands.get(cmd);
    if (!fn) throw new Error(`Unknown cmd: ${cmd}`);
    return fn(ack, seq, params);
  }
}

/** 预注册游戏命令 */
export function registerDefaultCommands(reg) {
  const registry = reg
    .registerHeartbeat()
    // 角色/系统
    // 🔴 首帧口径 = 游戏本体原值（h5 / 1.89.8-wx）：官方 H5 入口全员口径（2026-10-01 会话缺口
    // 实验 E4/E7 实证，docs/goldenfish-claim-session-gap-analysis.md）——activity_claimtaskreward
    // 受理需要「首帧口径对齐 + 进主城初始化序列」双因素，mix/2.21.2（自编口径）会被服务端拒。
    // 仅此帧带 platformExt/clientVersion，其余命令 body 不含这些字段，无 3000070 口径污染。
    .register("role_getroleinfo", {
      clientVersion: "1.89.8-wx",
      inviteUid: 0,
      platform: "hortor",
      platformExt: "h5",
      scene: "",
    })
    .register("system_getdatabundlever", { isAudit: false })
    .register("system_buygold", { buyNum: 1 })
    // 通用购买：黄金鱼竿(1012) 原价 600 金砖/根就走这条
    // （master 2026-10-01 抓包 `goldenfish/purchase_fishing_rod_no_discount.jsonl` 实证：
    //   body = { itemId: 1012, buyNum: 2 }，响应 SyncRewardResp；不经过商店清单/discount）
    .register("system_buyitem", { itemId: 0, buyNum: 1 })
    .register("system_claimhangupreward")
    .register("system_hangupupgrade", { upgradeNum: 1 })
    .register("system_signinreward")
    .register("system_mysharecallback", { isSkipShareCard: true, type: 2 })
    .register("system_custom", { key: "", value: 0 })
    // 兑换码（CDK）兑换：master 2026-10-17 抓包 local-data/misc/redemption_code.jsonl
    // 实证 body = { key: "wuzhounian2026", platformType: "h5" }，响应 SyncRewardResp；
    // key = 兑换码（大小写敏感），platformType 固定 "h5"（首帧口径同源）
    .register("system_claimcdkreward", { key: "", platformType: "h5" })

    // ── 进主城初始化序列所需命令（2026-10-01 补注册）────────────────────────────
    // 🔴 背景：`tasksGoldenfish.GOLDENFISH_ENTER_GAME_SEQUENCE`（36 帧，照抄游戏本体进主城的
    //    首屏请求）是 activity_claimtaskreward 被受理的**前置条件**之一（双因素，见
    //    docs/goldenfish-claim-session-gap-analysis.md）。但此前这 36 帧里**有 19 帧没进注册表**
    //    ⇒ 生产 runEnterGameSequence 一发送就抛 `Unknown cmd`，异常把连接打成 close 1006、
    //    后续帧全部只入队（就是"全帧入队/挂死"态）。bin-test 的 `commands:` 与 runInitSequence
    //    会自动兜底注册，**掩盖了这个缺口**（实验 E4/E7 因此"看起来"通过）。
    //    ⇒ 教训：研究用的 harness 比生产宽松时，结论会失真；注册覆盖率要单独核（见
    //    local-data/_check_registry.mjs）。
    // 默认 body 取抓包原值；序列里会传显式参数覆盖，这里的默认值只在单独调用时生效。
    .register("role_getfirstmonthdate")
    .register("system_getchatmessage", { channel: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] })
    .register("invite_getinfo")
    .register("collection_getinfo")
    .register("system_userminiprogram")
    .register("sky_getgdrolesky")
    .register("queue_getinfo", { queueType: "sky" })
    .register("system_getservertimestamp")
    .register("nmext_getinfo")
    .register("beginnerbox_getinfo")
    .register("boss_getstate", { bossId: 0 })
    .register("mail_getbattlefieldreportlist", { lastId: 0, category: 1, size: 60 })
    // 进城结算标记帧（序列第 31/36 帧）：服务端据此确认会话「已进入游戏」
    .register("role_backclaimreward")
    .register("friend_getfollowinfo", { friendId: 0 })
    .register("friend_list")
    .register("friend_applylist")
    .register("pkroom_getfightroominfo")
    .register("pkroom_getfightroomdetail", { roomId: "" })

    // 任务相关
    .register("task_claimdailypoint", { taskId: 1 })
    .register("task_claimdailyreward", { rewardId: 0 })
    .register("task_claimweekreward", { rewardId: 0 })

    // 好友/招募
    .register("friend_batch", { friendId: 0 })
    .register("hero_recruit", {
      byClub: false,
      recruitNumber: 1,
      recruitType: 3,
    })
    .register("item_openbox", { itemId: 2001, number: 10 })
    .register("item_batchclaimboxpointreward")
    .register("item_claimboxpointreward")
    .register("item_openpack")
    .register("item_consume")
    .register("rank_getserverrank")

    // 竞技场
    .register("arena_startarea")
    .register("fight_startlevel") // 获取 battleVersion
    .register("fight_calcleveltime") // 计算主线关卡战斗时长
    .register("fight_endlevel") // 提交本地战斗结果
    .register("fight_level", {}, { rawBody: true }) // 结算主线关卡
    .register("arena_getareatarget", { refresh: false })
    .register("arena_getarearank")

    // 商店
    .register("store_goodslist", { storeId: 1 })
    .register("store_buy", { goodsId: 1 })
    .register("store_purchase", { goodsId: 1 })
    .register("store_refresh", { storeId: 1 })
    // 商店自动购买列表（金鱼等活动商店；09-25 抓包 shop_list.jsonl）
    .register("store_getpurchase", {})
    .register("store_setpurchase", { purchaseCnt: 15, purchaseItemList: [] })

    // 金鱼/秋季活动（09-25 抓包 use_one_item.jsonl；漏注册会让帧根本发不出去→请求超时）
    .register("autumn_useitem", { itemNum: 1 })
    .register("autumn_getrolerank", {})

    // 军团
    .register("legion_getinfo")
    .register("legion_signin")
    .register("legion_getwarrank")
    .register("legionwar_getdetails")
    .register("legion_storebuygoods")
    .register("legion_kickout")
    .register("legion_applylist")
    .register("legion_approveapply")
    .register("legion_refuseapply")
    .register("legion_agree")
    .register("legion_ignore")
    .register("legion_research")
    .register("legion_resetresearch")

    .register("legion_getinfobyid")
    .register("legion_getarearank")
    .register("saltroad_getsaltroadwartotalrank")
    .register("legionwar_getgoldmonthwarrank")
    .register("legion_getopponent")
    .register("legion_getbattlefield")
    .register("legion_claimpayloadtask")
    .register("legion_claimpayloadtaskprogress")
    .register("saltroad_getwartype")
    .register("saltroad_getsaltroadwargrouprank")
    // 赛季淘汰赛助威（天工投票；2026-10-15 抓包 local-data/tiangong_vote/vote.jsonl，
    // SEND 帧逐字节精确复现。详见 docs/saltroad-season-out-cheer-protocol.md）
    .register("saltroad_getseasonoutrank")
    .register("saltroad_outcheer", { legionId: 1 })
    .register("league_getbattlefield")
    .register("league_getgroupopponent")
    .register("legion_signup") // 盐场报名

    // 邮件
    .register("mail_getlist", { category: [0, 4, 5], lastId: 0, size: 60 })
    .register("mail_claimallattachment", { category: 0 })
    .register("mail_getmtlinfo")
    .register("mail_getmtlshortinfo")

    // 学习问答
    .register("study_startgame")
    .register("study_answer")
    .register("study_claimreward", { rewardId: 1 })

    // 战斗相关
    .register("fight_starttower")
    .register("fight_startboss")
    .register("fight_startlegionboss")
    .register("fight_startdungeon")
    .register("fight_startpvp")

    // 怪异咸将塔
    .register("evotower_getinfo")
    .register("evotower_fight")
    .register("evotower_getlegionjoinmembers")
    .register("evotower_readyfight")
    .register("evotower_claimreward")
    .register("mergebox_getinfo")
    .register("mergebox_claimfreeenergy")
    .register("mergebox_openbox")
    .register("mergebox_automergeitem", { actType: 1 })
    .register("mergebox_mergeitem", { actType: 1 })
    .register("mergebox_claimcostprogress", { actType: 1 })
    .register("mergebox_claimmergeprogress", { actType: 1 })
    .register("evotower_claimtask", { taskId: 1 })
    // 怪异咸将塔 · 助力码（发方连接发对方的码；详见 docs/weird-tower-share-code-protocol.md）
    .register("evotower_getshareinfo")
    .register("evotower_getsharecode")
    .register("evotower_acceptsharebycode", { shareCode: "" })
    // 怪异咸将塔 · 俱乐部 legion buff（俱乐部人数档位 10/15/20/25）
    // 🔴 body 为空 {}，服务端决定给哪一档；**一次只领一档**，领满 N 档要连调 N 次。
    //    响应顶层 legionPrivilege = 已解锁全量档位；本次结果在 body.evoTower.legionPrivilege。
    //    详见 docs/weird-tower-legion-privilege-analysis.md
    .register("evotower_claimlegionprivilege")

    // 瓶子机器人
    .register("bottlehelper_claim")
    .register("bottlehelper_start", { bottleType: -1 })
    .register("bottlehelper_stop", { bottleType: -1 })

    // 军团匹配和签到
    .register("legionmatch_rolesignup")
    .register("legion_signin")

    // 钓鱼
    .register("artifact_lottery", { lotteryNumber: 1, newFree: true, type: 1 })
    .register("artifact_exchange")

    // 灯神相关
    .register("genie_sweep", { genieId: 1 })
    .register("genie_buysweep")

    // 礼包相关
    .register("discount_claimreward", { discountId: 1 })
    .register("collection_claimfreereward")
    .register("card_claimreward", { cardId: 1 })

    // 爬塔相关
    .register("tower_getinfo")
    .register("tower_claimreward")

    // 队伍相关
    .register("presetteam_getinfo")
    .register("presetteam_setteam")
    .register("presetteam_saveteam", { teamId: 1 })
    .register("role_gettargetteam")
    // 营地挑战
    .register("club_getinfo")
    .register("club_gettargetteam")
    .register("hero_calcpowerbyteam")
    .register("club_attack")
    .register("club_attackmonster")
    .register("club_taskclaim")
    .register("club_draw")
    .register("hero_exchange")
    .register("hero_gointobattle")
    .register("hero_gobackbattle")
    .register("artifact_load")
    .register("artifact_unload")
    .register("lordweapon_changedefaultweapon")
    .register("pearl_replaceskill")
    .register("pearl_exchangeskill")
    .register("pearl_unloadskill")

    // 武将升级相关
    .register("hero_heroupgradelevel") //武将升级
    .register("hero_heroupgradeorder") //武将进阶
    .register("hero_rebirth") //武将重新birth

    // 升星相关
    .register("hero_heroupgradestar")
    .register("book_upgrade")
    .register("book_claimpointreward")
    // 养鱼/神器（鱼）合并 + 图鉴点亮（docs/fish-merge-and-artifactbook-protocol.md）
    // ⚠️ artifact_upgradestar 响应是通用 SyncResp（resp=seq 匹配），body={heroId:-1, itemId}
    // ⚠️ book_batchupgrade 响应 Book_BatchUpgradeResp；book_claimpointreward 响应是 Item_OpenBoxResp
    .register("artifact_upgradestar")
    .register("book_batchupgrade")

    // 排名相关
    .register("rank_getroleinfo")

    // 梦魇相关
    .register("nightmare_getroleinfo")
    .register("dungeon_selecthero")
    .register("bosstower_gethelprank")
    .register("dungeon_buymerchant")
    // 活动/任务
    .register("activity_get")
    .register("activity_recyclewarorderrewardclaim")
    // 逍遥津（限时临时活动）：见 docs/xiaoyaojin-activity-protocol.md
    .register("activity_warorderget", { actId: 0 })
    .register("activity_warordertaskclaim", { actId: 0, missionId: 0 })
    .register("activity_warorderrewardclaim", { actId: 0 })
    .register("activity_commonbuygoods", { goodsId: 0 })
    .register("activity_claimsignreward", { activityId: 0, patchDay: 0 })
    // 周年庆拼图（2026-10-22 接入，抓包实证 local-data/anniversary/xyzw_1022.pcap）：
    //   activity_photo {activityId, num, pieceId} → Activity_PhotoResp
    //     （每块投 num 个 5290；photoActivityInfo.num=已投入数，num 传差值 10-num）
    //   activity_claimphotoreward {activityId, pieceId} → Activity_RewardResp
    //     （每块 50×5293 + 2000 钻石 + 1×5291，响应内 photoActivityInfo 指针已指向下一块）
    .register("activity_photo", { activityId: 0, num: 0, pieceId: 0 })
    .register("activity_claimphotoreward", { activityId: 0, pieceId: 0 })
    // 周年庆抽奖（2026-10-22 接入，抓包实证 local-data/anniversary/ann_lottery.jsonl）：
    //   activity_maydaylottery {times} → Activity_MayDayLotteryResp（十连 times=10 / 单抽 times=1）
    //   activity_maydayclaimbox {times} → Activity_MayDayClaimBoxResp（消耗积分开箱，出二选一候选）
    //   activity_maydayclaimreward {index} → Activity_MayDayClaimRewardResp（二选一领奖）
    // 🔴 后两条 master 明确要求**不自动化**（特别奖是二选一、要人判断），他自己在游戏里手点；
    //    此处注册只为协议完整 + 日后可能手动诊断，批处理里不接按钮。
    .register("activity_maydaylottery", { times: 1 })
    .register("activity_maydayclaimbox", { times: 1 })
    .register("activity_maydayclaimreward", { index: 0 })
    // 🔴 金鱼消耗活动「领取进度奖励」（2026-10-01 补注册）：`missionId = (slot-1)*20 + round`，
    // 必须带 activityId（只发 missionId 服务端不响应）。响应 cmd = Activity_RewardResp。
    // ⚠️ 此前**漏注册** ⇒ 生产发送即抛 `Unknown cmd: activity_claimtaskreward`，
    //    且异常会把该连接打成 close 1006、后续帧全部只入队（"全帧入队"态）——
    //    bin-test 的 `commands:` 模式会自动兜底注册，掩盖了这个缺口（实验 E4/E7 就是这么过的）。
    .register("activity_claimtaskreward", { activityId: 0, missionId: 0 })
    .register("activity_getlotteryinfo")
    .register("activity_lottery", { times: 1 })
    // 累计抽奖奖励：每档固定 +2 张抽奖券 5283（2026-09-25 抓包实证 id 11~15）
    .register("activity_claimlotterycumulative", { id: 0 })
    // 兑换商店：消耗 5284（每 50 抽产出 1 个）换道具
    .register("activity_exchange", {
      activityId: 0,
      goodsId: 0,
      quantity: 0,
    })
    .register("activity_buystoregoods", {
      activityId: 6,
      goodsIndex: 0,
      buyNum: 1,
    }) // 招募周一次性奖励（5个招募令）
    .register("activity_claimredquenchreward")
    // 宝箱周**达标**奖励（4 轮 → 珍珠）：抓包实证 local-data/misc/clear_inventory.jsonl（2026-09-28）。
    //   SEND Activity_ClaimWeekActRewardResp resp=39 对应本帧 seq=39（可 Promise 匹配）。
    //   RECV reward:[{type:3,itemId:1013,value:4}] = 4× 珍珠(1013)；
    //        role.statistics["week:act:cr:cnt:2"] = 本期已兑次数，statisticsTime 为周期锚点(秒)。
    // 🔴 selectRewardsMap 的 key 是 **BON 整数 5**，不是字符串 "5" —— BON 的 object 分支只能写
    //    字符串键，整数键必须用 **Map**。写成 `{ 5: 4 }` 会编码成 `05 01 35`（字符串），
    //    与抓包差 2 字节。逐字节复现脚本：local-data/misc/_verify_weekact.mjs（body / frame 均 ✅）。
    .register("activity_claimweekactreward", {
      typ: 2,
      selectRewardsMap: new Map([[5, 4]]),
    })
    // 周一白玉（免费卡包）：服务端按 statisticsTime["night:mare:buy:<id>"] 判「每周一」，
    // 客户端无需判星期，重复领由服务端挡。见 docs/monday-jade-and-pkroom-appoint-protocol.md
    .register("activity_claimrolluppack", { id: 17 })
    // PK 房预约：body 全空，服务端自行认定当前房；成功后回 SyncResp（非 *Resp）
    .register("pkroom_appoint")
    .register("legion_getpayloadtask")
    .register("legion_getpayloadkillrecord")
    .register("legion_getpayloadbf")
    .register("legion_getpayloadrecord")
    .register("warguess_getrank")
    .register("warguess_startguess")
    .register("warguess_getguesscoinreward")
    .register("legion_payloadsignup") // 蟠桃报名

    // 珍宝阁相关
    .register("collection_claimfreereward")
    .register("collection_goodslist")

    // 扭蛋相关
    .register("gacha_drawreward", { num: 1, isGroup: false })

    // 功法
    .register("legacy_getinfo")
    .register("legacy_claimhangup")
    // 启动功法产出（body 全空）：抓包实证 local-data/misc/gongfa_start.jsonl（2026-10-24）
    //   SEND legacy_getinfo     seq=47 → Legacy_GetInfoResp    { roleLegacy.hangUpBeginTime: 0 }
    //   SEND legacy_beginhangup seq=48 → Legacy_BeginHangUpResp { roleLegacy.hangUpBeginTime: 1792728830001 }
    // 🔴 每期功法结束后服务端的 hangUpBeginTime 归 0，此时直接 legacy_claimhangup 会报错，
    //    必须先发本命令重启本期产出计时。
    .register("legacy_beginhangup")
    // 功法残卷赠送
    .register("legacy_gift_getlist")
    .register("legacy_gift_send", { recipientId: 0, itemId: 0, quantity: 0 })
    .register("legacy_gift_received")
    // 安全密码验证
    .register("role_commitpassword", { password: "", passwordType: 1 })
    // 功法残卷发送
    .register("legacy_sendgift", { itemCnt: 0, legacyUIds: [], targetId: 0 })

    // 装备淬炼相关
    .register("equipment_confirm", {
      heroId: 0,
      part: 0,
      quenchId: 0,
      quenches: {},
    })
    .register("equipment_quench", {
      heroId: 0,
      part: 0,
      quenchId: 0,
      quenches: {},
      seed: 0,
      skipOrange: false,
    })
    .register("equipment_updatequenchlock", {
      heroId: 0,
      part: 0,
      slot: 0,
      isLocked: false,
    })

    // 咸王宝库
    .register("matchteam_getroleteaminfo")
    .register("bosstower_getinfo")
    .register("bosstower_startboss")
    .register("bosstower_startbox")
    .register("discount_getdiscountinfo")

    // 换皮闯关相关
    .register("towers_getinfo")
    .register("towers_start")
    .register("towers_fight")

    // 周年庆（临时活动，2026-10-17 抓包实证，见 local-data/anniversary/ann_daily_boss_full.jsonl）
    // ① 一次性奖励：common_claimtotalreward {activityId, configId} → Common_RewardResp
    // ② 签到/助力：celebrate_sign / celebrate_claimfullserver {idList} /
    //    celebrate_claimpersonal {idList} → Celebrate_ClaimResp；
    //    celebrate_getcelebrateinfo → Celebrate_GetCelebrateInfoResp（celebrate_sign 也回这个）
    // ③ 集卡读卡：linkcard_readcard {cardId, readNum} → SyncResp
    .register("common_claimtotalreward", { activityId: 0, configId: 0 })
    .register("celebrate_getcelebrateinfo")
    .register("celebrate_sign")
    .register("celebrate_claimfullserver", { idList: [] })
    .register("celebrate_claimpersonal", { idList: [] })
    .register("linkcard_readcard", { cardId: 0, readNum: 0 })

    //发送游戏内消息
    .register("system_sendchatmessage")

    // 盐杯竞猜
    .register("saltcup26_getbetinfo")
    .register("saltcup26_placebet", { matchId: "", pick: 0 })

    // 换皮闯关领奖
    .register("activity_startactegame", { actId: 0 })
    .register("activity_actegamestageclaim", { actId: 0 })

    // 逐鹿盐山竞猜
    .register("apex_getroleinfo")
    .register("apex_getguesslist", { scheduleId: 0, idx: 0 })
    .register("apex_guess", { teamId: "" })
    .register("apex_get64oppomap", { scheduleId: 0, groupId: 0 });
  registry.commands.set(
    "fight_startareaarena",
    (ack = 0, seq = 0, params = {}) => {
      if (params?.targetId === undefined || params?.targetId === null) {
        throw new Error("fight_startareaarena requires targetId in params");
      }
      // battleVersion 由调用方通过 params 传入
      const payload = { ...params };
      const body = registry.encoder?.bon?.encode
        ? registry.encoder.bon.encode(payload)
        : payload;

      return {
        cmd: "fight_startareaarena",
        ack,
        seq,
        time: Date.now(),
        body,
      };
    },
  );

  registry.commands.set("fight_startpvp", (ack = 0, seq = 0, params = {}) => {
    // battleVersion 由调用方通过 params 传入
    const payload = { ...params };
    const body = registry.encoder?.bon?.encode
      ? registry.encoder.bon.encode(payload)
      : payload;

    return {
      cmd: "fight_startpvp",
      ack,
      seq,
      time: Date.now(),
      body,
    };
  });

  return registry;
}

/**
 * XYZW WebSocket 客户端
 */
export class XyzwWebSocketClient {
  constructor({ url, utils, heartbeatMs = 5000 }) {
    this.url = url;
    this.utils = utils || g_utils;
    this.enc = this.utils?.getEnc ? this.utils.getEnc("auto") : undefined;

    this.socket = null;
    this.ack = 0;
    this.seq = 0;
    this.sendQueue = [];
    this.sendQueueTimer = null;
    this.heartbeatTimer = null;
    this.heartbeatInterval = heartbeatMs;
    this.sendCache = $CacheManager.getCache(this.url, { timeout: 1000 });

    this.dialogStatus = false;
    this.messageListener = null;
    this.showMsg = false;
    this.connected = false;
    this.isReconnecting = false; // 重连状态标志

    this.promises = Object.create(null);
    this.registry = registerDefaultCommands(
      new CommandRegistry(this.utils, this.enc),
    );

    // WebSocket客户端初始化

    // 状态回调
    this.onConnect = null;
    this.onDisconnect = null;
    this.onError = null;
  }

  /** 初始化连接 */
  init() {
    wsLogger.info(`连接: ${this.url.split("?")[0]}`);

    this.socket = new WebSocket(this.url);

    this.socket.onopen = () => {
      wsLogger.info("连接成功");
      this.connected = true;
      // 启动心跳机制
      this._setupHeartbeat();
      // 启动消息队列处理
      this._processQueueLoop();
      if (this.onConnect) this.onConnect();
    };

    this.socket.onmessage = (evt) => {
      try {
        let packet;
        if (typeof evt.data === "string") {
          packet = JSON.parse(evt.data);
        } else if (evt.data instanceof ArrayBuffer) {
          // 二进制数据需要自动检测并解码
          packet = this.utils?.parse
            ? this.utils.parse(evt.data, "auto")
            : evt.data;

          // 移除特定命令的控制台直出日志，统一用 wsLogger/gameLogger 控制
        } else if (evt.data instanceof Blob) {
          // 处理Blob数据
          // 收到Blob数据
          evt.data.arrayBuffer().then((buffer) => {
            try {
              packet = this.utils?.parse
                ? this.utils.parse(buffer, "auto")
                : buffer;
              // Blob解析完成

              // 处理消息体解码（ProtoMsg会自动解码）
              if (packet instanceof Object && packet.rawData !== undefined) {
                gameLogger.verbose(
                  "ProtoMsg Blob消息，使用rawData:",
                  packet.rawData,
                );
              } else if (packet.body && this.shouldDecodeBody(packet.body)) {
                try {
                  if (this.utils && this.utils.bon && this.utils.bon.decode) {
                    // 转换body数据为Uint8Array
                    const bodyBytes = this.convertToUint8Array(packet.body);
                    if (bodyBytes) {
                      const decodedBody = this.utils.bon.decode(bodyBytes);
                      gameLogger.debug(
                        "BON Blob解码成功:",
                        packet.cmd,
                        decodedBody,
                      );
                      // 不修改packet.body，而是创建一个新的属性存储解码后的数据
                      packet.decodedBody = decodedBody;
                    }
                  } else {
                    gameLogger.warn("BON解码器不可用 (Blob)");
                  }
                } catch (error) {
                  gameLogger.error(
                    "BON Blob消息体解码失败:",
                    error.message,
                    packet.cmd,
                  );
                }
              }

              // 更新 ack 为服务端最新的 seq（若存在）
              const actualPacket = packet._raw || packet;
              const incomingSeq =
                typeof actualPacket?.seq === "number"
                  ? actualPacket.seq
                  : typeof packet?.seq === "number"
                    ? packet.seq
                    : undefined;
              if (typeof incomingSeq === "number" && incomingSeq >= 0) {
                this.ack = incomingSeq;
              }

              if (this.showMsg) {
                // 收到Blob消息
              }

              // 回调处理
              if (this.messageListener) {
                this.messageListener(packet);
              }

              // Promise 响应处理
              this._handlePromiseResponse(packet);
            } catch (error) {
              gameLogger.error("Blob解析失败:", error.message);
            }
          });
          return; // 异步处理，直接返回
        } else {
          gameLogger.warn("未知数据类型:", typeof evt.data, evt.data);
          packet = evt.data;
        }

        if (this.showMsg) {
          gameLogger.verbose("收到消息:", packet);
        }

        // 处理消息体解码（ProtoMsg会自动解码）
        if (packet instanceof Object && packet.rawData !== undefined) {
          gameLogger.verbose("ProtoMsg消息，使用rawData:", packet.rawData);
        } else {
          // 处理可能存在_raw包装的情况
          const actualPacket = packet._raw || packet;

          // 更新 ack 为服务端最新的 seq（若存在）
          const incomingSeq =
            typeof actualPacket.seq === "number"
              ? actualPacket.seq
              : typeof packet.seq === "number"
                ? packet.seq
                : undefined;
          if (typeof incomingSeq === "number" && incomingSeq >= 0) {
            this.ack = incomingSeq;
          }

          if (actualPacket.body && this.shouldDecodeBody(actualPacket.body)) {
            try {
              if (this.utils && this.utils.bon && this.utils.bon.decode) {
                // 转换body数据为Uint8Array
                const bodyBytes = this.convertToUint8Array(actualPacket.body);
                if (bodyBytes) {
                  const decodedBody = this.utils.bon.decode(bodyBytes);
                  gameLogger.debug(
                    "BON解码成功:",
                    actualPacket.cmd || packet.cmd,
                    decodedBody,
                  );
                  // 将解码后的数据存储到原始packet中
                  packet.decodedBody = decodedBody;
                  // 如果有_raw结构，也存储到_raw中
                  if (packet._raw) {
                    packet._raw.decodedBody = decodedBody;
                  }
                }
              } else {
                gameLogger.warn("BON解码器不可用");
              }
            } catch (error) {
              gameLogger.error(
                "BON消息体解码失败:",
                error.message,
                actualPacket.cmd || packet.cmd,
              );
            }
          }
        }

        // 回调处理
        if (this.messageListener) {
          this.messageListener(packet);
        }

        // Promise 响应处理
        this._handlePromiseResponse(packet);
      } catch (error) {
        gameLogger.error("消息处理失败:", error.message);
      }
    };

    this.socket.onclose = (evt) => {
      wsLogger.info(`WebSocket 连接关闭: ${evt.code} ${evt.reason || ""}`);
      wsLogger.debug("关闭详情:", {
        code: evt.code,
        reason: evt.reason || "未提供原因",
        wasClean: evt.wasClean,
        timestamp: new Date().toISOString(),
      });
      this.connected = false;
      this._clearTimers();
      if (this.onDisconnect) this.onDisconnect(evt);
      if (this.sendCache) {
        $CacheManager.delCache(this.url);
      }
    };

    this.socket.onerror = (error) => {
      wsLogger.error("WebSocket 错误:", error);
      this.connected = false;
      this._clearTimers();
      if (this.onError) this.onError(error);
    };
  }

  /** 注册消息回调 */
  setMessageListener(fn) {
    this.messageListener = fn;
  }

  /** 控制台消息开关 */
  setShowMsg(val) {
    this.showMsg = !!val;
  }

  /** 判断是否需要解码body */
  shouldDecodeBody(body) {
    if (!body) return false;

    // Uint8Array或Array格式
    if (body instanceof Uint8Array || Array.isArray(body)) {
      return true;
    }

    // 对象格式的数字数组（从图片中看到的格式）
    if (typeof body === "object" && body.constructor === Object) {
      // 检查是否是数字键的对象（例如 {"0": 8, "1": 2, ...}）
      const keys = Object.keys(body);
      return keys.length > 0 && keys.every((key) => !isNaN(parseInt(key)));
    }

    return false;
  }

  /** 转换body为Uint8Array */
  convertToUint8Array(body) {
    if (!body) return null;

    if (body instanceof Uint8Array) {
      return body;
    }

    if (Array.isArray(body)) {
      return new Uint8Array(body);
    }

    // 对象格式的数字数组转换为Uint8Array
    if (typeof body === "object" && body.constructor === Object) {
      const keys = Object.keys(body)
        .map((k) => parseInt(k))
        .sort((a, b) => a - b);
      if (keys.length > 0) {
        const maxIndex = Math.max(...keys);
        const arr = new Array(maxIndex + 1).fill(0);
        for (const [key, value] of Object.entries(body)) {
          const index = parseInt(key);
          if (!isNaN(index) && typeof value === "number") {
            arr[index] = value;
          }
        }
        gameLogger.debug("转换对象格式body为Uint8Array:", arr.length, "bytes");
        return new Uint8Array(arr);
      }
    }

    return null;
  }

  /** 尝试为日志解码BON体，成功返回对象 */
  decodeBodyForLog(body) {
    if (!body) return null;
    const decoder = this.utils?.bon?.decode;
    if (typeof decoder !== "function") return null;

    let bytes = null;
    if (body instanceof Uint8Array) {
      bytes = body;
    } else if (Array.isArray(body)) {
      bytes = new Uint8Array(body);
    } else if (this.shouldDecodeBody(body)) {
      bytes = this.convertToUint8Array(body);
    }

    if (!bytes) return null;

    try {
      return decoder(bytes);
    } catch (error) {
      gameLogger.warn("日志解析BON失败:", error.message);
      return null;
    }
  }

  /** 重连（防重复连接版本） */
  reconnect() {
    // 防止重复重连
    if (this.isReconnecting) {
      wsLogger.debug("重连已在进行中，跳过此次重连请求");
      return;
    }

    this.isReconnecting = true;
    wsLogger.info("开始WebSocket重连...");

    // 先断开现有连接
    this.disconnect();

    // 延迟重连，避免过于频繁
    setTimeout(() => {
      try {
        this.init();
      } finally {
        // 无论成功或失败都重置重连状态
        setTimeout(() => {
          this.isReconnecting = false;
        }, 2000); // 2秒后允许下次重连
      }
    }, 1000);
  }

  /** 断开连接 */
  disconnect() {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.connected = false;
    this._clearTimers();
  }

  /** debounceSend */
  // 在 CmdDebounceMap 中的命令会被节流，
  // 避免短时间内重复发送同一命令导致服务器压力过大或逻辑错误
  // 例如 "role_getroleinfo" 这种频繁请求角色信息的命令就适合使用 debounceSend
  // 他会在第一次请求后缓存结果，在指定的 timeout 时间内如果再次请求同一命令，就直接返回缓存的结果，而不是再次发送请求
  async debounceSend(cmd, ...args) {
    if (CmdDebounceMap[cmd]) {
      gameLogger.info(`Debounce 发送命令排期: ${cmd}`);
      return this.sendCache.get(
        cmd,
        async (c) => {
          gameLogger.info(`Debounce 发送命令执行: ${c}`);
          return await this.sendWithPromise(cmd, ...args);
        },
        {
          timeout: CmdDebounceMap[cmd],
        },
      );
    } else {
      return this.sendWithPromise(cmd, ...args);
    }
  }

  /** 发送消息 */
  send(cmd, params = {}, options = {}) {
    if (!this.connected) {
      wsLogger.warn(`WebSocket 未连接，消息已入队: ${cmd}`);
      // 防止频繁重连
      if (!this.dialogStatus && !this.isReconnecting) {
        this.dialogStatus = true;
        wsLogger.info("自动触发重连...");
        this.reconnect();
        setTimeout(() => {
          this.dialogStatus = false;
        }, 2000);
      }
    }

    // 移除特定命令的控制台直出日志，统一用 wsLogger 控制

    // 统一在入队时分配 seq，避免与 Promise 版本竞争导致重复
    const assignedSeq =
      options.seq !== undefined
        ? options.seq
        : cmd === "heart_beat"
          ? 0
          : ++this.seq;

    const task = {
      cmd,
      params,
      seq: assignedSeq,
      respKey: options.respKey || cmd,
      sleep: options.sleep || 0,
      onSent: options.onSent,
    };

    this.sendQueue.push(task);
    return task;
  }

  /** Promise 版发送 */
  sendWithPromise(cmd, params = {}, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (!this.connected && !this.socket) {
        return reject(new Error("WebSocket 连接已关闭"));
      }

      // 为此请求生成唯一的seq值
      const requestSeq = ++this.seq;

      // 设置 Promise 状态，使用seq作为键
      this.promises[requestSeq] = { resolve, reject, originalCmd: cmd };

      // 超时处理
      const timer = setTimeout(() => {
        delete this.promises[requestSeq];
        reject(new Error(`请求超时: ${cmd} (${timeoutMs}ms)`));
      }, timeoutMs);

      // 发送消息，直接传递seq
      this.send(cmd, params, {
        seq: requestSeq,
        onSent: () => {
          // 消息发送成功后，不要清除超时器，让它继续等待响应
          // 只有在收到响应或超时时才清除
        },
      });
    });
  }

  /** 发送心跳 */
  sendHeartbeat() {
    wsLogger.verbose("发送心跳消息");
    this.send("heart_beat", {}, { respKey: "_sys/ack" });
  }

  /** 获取角色信息 */
  getRoleInfo(params = {}) {
    return this.sendWithPromise("role_getroleinfo", params);
  }

  /** 获取数据版本 */
  getDataBundleVersion(params = {}) {
    return this.sendWithPromise("system_getdatabundlever", params);
  }

  /** 签到 */
  signIn() {
    return this.sendWithPromise("system_signinreward");
  }

  /** 领取日常任务奖励 */
  claimDailyReward(rewardId = 0) {
    return this.sendWithPromise("task_claimdailyreward", { rewardId });
  }

  /** =============== 内部方法 =============== */

  /** 设置心跳 */
  _setupHeartbeat() {
    // 延迟3秒后开始发送第一个心跳，避免连接刚建立就发送
    setTimeout(() => {
      if (this.connected && this.socket?.readyState === WebSocket.OPEN) {
        wsLogger.debug("开始发送首次心跳");
        this.sendHeartbeat();
      }
    }, 3000);

    // 设置定期心跳
    this.heartbeatTimer = setInterval(() => {
      if (this.connected && this.socket?.readyState === WebSocket.OPEN) {
        this.sendHeartbeat();
      } else {
        wsLogger.warn("心跳检查失败: 连接状态异常");
      }
    }, this.heartbeatInterval);
  }

  /** 队列处理循环 */
  _processQueueLoop() {
    if (this.sendQueueTimer) clearInterval(this.sendQueueTimer);

    this.sendQueueTimer = setInterval(async () => {
      if (!this.sendQueue.length) return;
      if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return;

      const task = this.sendQueue.shift();
      if (!task) return;

      try {
        // 直接使用任务指定的 seq（已在入队时分配）
        const raw = this.registry.build(
          task.cmd,
          this.ack,
          task.seq,
          task.params,
        );

        // 发送前日志（仅标准五段）
        if (raw && raw.cmd !== "_sys/ack") {
          const decodedBody = this.decodeBodyForLog(raw.body);
          wsLogger.info("📤 发送报文", {
            cmd: raw.cmd,
            ack: raw.ack ?? 0,
            seq: raw.seq ?? 0,
            time: raw.time,
            body: decodedBody ?? formatBodyForLog(raw.body),
          });
        }

        // 自增逻辑已在入队时统一处理，这里不再修改 this.seq

        // 编码并发送
        const bin = this.registry.encodePacket(raw);
        this.socket?.send(bin);

        if (this.showMsg || task.cmd === "heart_beat") {
          wsLogger.wsMessage("local", task.cmd, false);
          if (this.showMsg) {
            wsLogger.verbose("原始数据:", raw);
            wsLogger.verbose("编码后数据:", bin);
            wsLogger.verbose(
              "编码类型:",
              typeof bin,
              bin instanceof Uint8Array ? "Uint8Array (加密)" : "String (明文)",
            );
            if (bin instanceof Uint8Array && bin.length > 0) {
              wsLogger.verbose(
                `加密验证: 前8字节 [${Array.from(bin.slice(0, 8)).join(", ")}]`,
              );
            }
          }
        }

        // 触发发送回调
        if (task.onSent) {
          try {
            const meta = {
              respKey: task.respKey,
              cmd: task.cmd,
              seq: raw?.seq ?? task.seq,
              ack: raw?.ack ?? this.ack,
              time: raw?.time ?? Date.now(),
            };
            task.onSent(meta);
          } catch (error) {
            wsLogger.warn("发送回调执行失败:", error);
          }
        }

        // 可选延时
        if (task.sleep) await sleep(task.sleep);
      } catch (error) {
        wsLogger.error(`发送消息失败: ${task.cmd}`, error);
      }
    }, 50);
  }

  /** 处理 Promise 响应 */
  _handlePromiseResponse(packet) {
    // 优先使用resp字段进行响应匹配（新的正确方式）
    if (packet.resp !== undefined && this.promises[packet.resp]) {
      const promiseData = this.promises[packet.resp];
      delete this.promises[packet.resp];

      // 获取响应数据，优先使用 rawData（ProtoMsg 自动解码），然后 decodedBody（手动解码），最后 body
      const responseBody =
        packet.rawData !== undefined
          ? packet.rawData
          : packet.decodedBody !== undefined
            ? packet.decodedBody
            : packet.body;

      if (packet.code === 0 || packet.code === undefined) {
        promiseData.resolve(responseBody || packet);
      } else {
        // 错误描述优先级与字段挂载见 protocolError.js
        // （服务端 error 文案优先于兜底：幻塔助力 12200100/12200090 只在 error 里给提示）
        promiseData.reject(createServerError(packet));
      }
      return;
    }

    // 兼容旧的基于cmd名称的匹配方式（保留为向后兼容）
    const cmd = packet.cmd;
    if (!cmd) return;
    const respCmdKey = typeof cmd === "string" ? cmd.toLowerCase() : cmd;

    // 命令到响应的映射 - 处理响应命令与原始命令不匹配的情况
    const responseToCommandMap = {
      // 1:1 响应映射（优先级高）
      fight_startpvpresp: "fight_startpvp",
      activity_getresp: "activity_get",
      collection_goodslistresp: "collection_goodslist",
      collection_claimfreerewardresp: "collection_claimfreereward",
      legion_getarearankresp: "legion_getarearank",
      legionwar_getgoldmonthwarrankresp: "legionwar_getgoldmonthwarrank",
      nightmare_getroleinforesp: "nightmare_getroleinfo",
      fight_startlevelresp: "fight_startlevel",
      fight_calcleveltimeresp: "fight_calcleveltime",
      fight_endlevelresp: "fight_endlevel",
      fight_levelresp: "fight_level",
      studyresp: "study_startgame",
      role_getroleinforesp: "role_getroleinfo",
      apex_getroleinforesp: "apex_getroleinfo",
      apex_getguesslistresp: "apex_getguesslist",
      apex_guessresp: "apex_guess",
      apex_get64oppomapresp: "apex_get64oppomap",
      hero_recruitresp: "hero_recruit",
      friend_batchresp: "friend_batch",
      system_claimhanguprewardresp: "system_claimhangupreward",
      system_hangupupgraderesp: "system_hangupupgrade",
      item_openboxresp: [
        "item_openbox",
        "item_batchclaimboxpointreward",
        "item_claimboxpointreward",
      ],
      item_consumeresp: "item_consume",
      bottlehelper_claimresp: "bottlehelper_claim",
      bottlehelper_startresp: "bottlehelper_start",
      bottlehelper_stopresp: "bottlehelper_stop",
      legion_signinresp: "legion_signin",
      fight_startbossresp: "fight_startboss",
      fight_startlegionbossresp: "fight_startlegionboss",
      fight_startareaarenaresp: "fight_startareaarena",
      arena_startarearesp: "arena_startarea",
      arena_getareatargetresp: "arena_getareatarget",
      arena_getarearankresp: "arena_getarearank",
      presetteam_saveteamresp: "presetteam_saveteam",
      presetteam_getinforesp: "presetteam_getinfo",
      mail_claimallattachmentresp: "mail_claimallattachment",
      store_buyresp: "store_purchase",
      system_getdatabundleverresp: "system_getdatabundlever",
      tower_claimrewardresp: "tower_claimreward",
      fight_starttowerresp: "fight_starttower",
      evotowerinforesp: "evotower_getinfo",
      evotower_fightresp: "evotower_fight",
      evotower_getlegionjoinmembersresp: "evotower_getlegionjoinmembers",
      mergeboxinforesp: "mergebox_getinfo",
      mergebox_claimfreeenergyresp: "mergebox_claimfreeenergy",
      mergebox_openboxresp: "mergebox_openbox",
      mergebox_automergeitemresp: "mergebox_automergeitem",
      mergebox_mergeitemresp: "mergebox_mergeitem",
      mergebox_claimcostprogressresp: "mergebox_claimcostprogress",
      mergebox_claimmergeprogressresp: "mergebox_claimmergeprogress",
      evotower_claimtaskresp: "evotower_claimtask",
      // 助力码：响应命令 = PascalCase 响应名小写化
      evotower_getshareinforesp: "evotower_getshareinfo",
      evotower_getsharecoderesp: "evotower_getsharecode",
      evotower_acceptsharebycoderesp: "evotower_acceptsharebycode",
      // 俱乐部 legion buff：响应 cmd = EvoTower_ClaimLegionPrivilegeResp → 小写去下划线
      evotower_claimlegionprivilegeresp: "evotower_claimlegionprivilege",
      item_openpackresp: "item_openpack",
      equipment_quenchresp: "equipment_quench",
      // 装备淬炼高属性二次确认：响应名与请求名不同，补映射避免 Promise 超时
      equipment_confirmresp: "equipment_confirm",
      rank_getserverrankresp: "rank_getserverrank",
      legion_claimpayloadtaskresp: "legion_claimpayloadtask",
      legion_claimpayloadtaskprogressresp: "legion_claimpayloadtaskprogress",
      saltroad_getwartyperesp: "saltroad_getwartype",
      saltroad_getsaltroadwartotalrankresp: "saltroad_getsaltroadwartotalrank",
      // 赛季淘汰赛助威：响应 SaltRoad_GetSeasonOutRankResp（resp=seq 亦可匹配）
      saltroad_getseasonoutrankresp: "saltroad_getseasonoutrank",
      warguess_getrankresp: "warguess_getrank",
      warguess_startguessresp: "warguess_startguess",
      warguess_getguesscoinrewardresp: "warguess_getguesscoinreward",
      league_getbattlefieldresp: "league_getbattlefield",
      league_getgroupopponentresp: "league_getgroupopponent",
      legion_signupresp: "legion_signup",
      legion_payloadsignupresp: "legion_payloadsignup",
      pearl_replaceskillresp: "pearl_replaceskill",
      pearl_exchangeskillresp: "pearl_exchangeskill",
      pearl_unloadskillresp: "pearl_unloadskill",
      // 咸王宝库
      matchteam_getroleteaminforesp: "matchteam_getroleteaminfo",
      bosstower_getinforesp: "bosstower_getinfo",
      bosstower_startbossresp: "bosstower_startboss",
      bosstower_startboxresp: "bosstower_startbox",
      discount_getdiscountinforesp: "discount_getdiscountinfo",
      // 升星相关响应映射
      hero_heroupgradestarresp: "hero_heroupgradestar",
      hero_heroupgradelevelresp: "hero_heroupgradelevel",
      hero_heroupgradeorderresp: "hero_heroupgradeorder",
      book_upgraderesp: "book_upgrade",
      book_claimpointrewardresp: "book_claimpointreward",
      // 养鱼/神器（fishMerge）：batchupgrade 有专用 Resp；upgradestar 响应是
      // SyncResp / claimpointreward 响应是 Item_OpenBoxResp，均靠 resp=seq 匹配
      book_batchupgraderesp: "book_batchupgrade",
      // 军团信息
      legion_getinforesp: "legion_getinfo",
      legion_getinforresp: "legion_getinfo",
      club_getinforesp: "club_getinfo",
      club_gettargetteamresp: "club_gettargetteam",
      hero_calcpowerbyteamresp: "hero_calcpowerbyteam",
      club_attackresp: "club_attack",
      club_attackmonsterresp: "club_attackmonster",
      club_taskclaimresp: "club_taskclaim",
      club_drawresp: "club_draw",
      // 车辆相关响应映射
      role_gettargetteamresp: "role_gettargetteam",
      // 战令：三个命令都回 Activity_WarOrderClaimResp
      // （逍遥津每日任务 / 战令等级奖励 / 战令奖励宝箱 / 回收战令奖励）
      activity_warorderclaimresp: [
        "activity_warordertaskclaim",
        "activity_warorderrewardclaim",
        "activity_recyclewarorderrewardclaim",
      ],
      // 逍遥津（限时临时活动）响应映射
      activity_warordergetresp: "activity_warorderget",
      // Activity_RewardResp 多命令共用：签到 / 每日任务 / 周年庆拼图领奖（2026-10-22）
      activity_rewardresp: [
        "activity_claimsignreward",
        "activity_claimtaskreward",
        "activity_claimphotoreward",
      ],
      // 周年庆拼图（2026-10-22）：activity_photo → Activity_PhotoResp
      activity_photoresp: "activity_photo",
      // 宝箱周达标奖励：响应 Activity_ClaimWeekActRewardResp（抓包 resp=seq 可匹配）
      activity_claimweekactrewardresp: "activity_claimweekactreward",
      activity_getlotteryinforesp: "activity_getlotteryinfo",
      activity_lotteryresp: "activity_lottery",
      activity_claimlotterycumulativeresp: "activity_claimlotterycumulative",
      // 周年庆抽奖（2026-10-22）
      activity_maydaylotteryresp: "activity_maydaylottery",
      activity_maydayclaimboxresp: "activity_maydayclaimbox",
      activity_maydayclaimrewardresp: "activity_maydayclaimreward",
      // 兑换商店回的是通用奖励响应 Common_RewardResp
      // 周年庆一次性奖励（common_claimtotalreward）也回 Common_RewardResp
      commonrewardresp: ["activity_exchange", "common_claimtotalreward"],
      arena_getarearankresp: "arena_getarearank",
      bosstower_gethelprankresp: "bosstower_gethelprank",
      // 功法相关响应映射
      legacy_getinforesp: "legacy_getinfo",
      legacy_claimhangupresp: "legacy_claimhangup",
      legacy_beginhangupresp: "legacy_beginhangup",
      legacy_sendgiftresp: "legacy_sendgift",
      legacy_getgiftsresp: "legacy_getgifts",
      // 盐杯竞猜响应映射
      saltcup26_getbetinforesp: "saltcup26_getbetinfo",
      saltcup26_placebetresp: "saltcup26_placebet",
      activity_takeegamerewardresp: "activity_startactegame",
      // 周一白玉：响应 Activity_ClaimRollUpPackResp
      activity_claimrolluppackresp: "activity_claimrolluppack",
      // 换皮闯关相关响应映射
      towers_getinforesp: "towers_getinfo",
      towers_startresp: "towers_start",
      towers_fightresp: "towers_fight",
      // 周年庆签到/助力（2026-10-17 抓包实证）：
      // celebrate_sign 成功回的不是 *_signresp，而是 Celebrate_GetCelebrateInfoResp（resp=seq 可匹配）；
      // celebrate_claimfullserver / celebrate_claimpersonal 都回 Celebrate_ClaimResp。
      celebrate_getcelebrateinforesp: [
        "celebrate_getcelebrateinfo",
        "celebrate_sign",
      ],
      celebrate_claimresp: [
        "celebrate_claimfullserver",
        "celebrate_claimpersonal",
      ],
      // 特殊响应映射 - 有些命令有独立响应，有些用同步响应
      task_claimdailyrewardresp: "task_claimdailyreward",
      task_claimweekrewardresp: "task_claimweekreward",

      // 同步响应映射（优先级低）

      legion_researchresp: ["legion_research", "legion_resetresearch"],
      syncresp: [
        "system_mysharecallback",
        "task_claimdailypoint",
        "role_commitpassword",
        "hero_gointobattle",
        "hero_gobackbattle",
        "lordweapon_changedefaultweapon",
        // PK 房预约：成功后回 SyncResp（不是 pkroom_appointresp），
        // 房号在 body.role.statistics["pk:appoint:room:id"]。
        // ⚠️ 同时会有一条 {seq,ack,time,code:11900050,error:"感谢您预约本场比赛…"} 信封，
        //    它无 resp 无 cmd → 会被 _handlePromiseResponse 直接忽略，不影响本 Promise。
        "pkroom_appoint",
        // 赛季淘汰赛助威：成功后回 SyncResp（不是 saltroad_outcheerresp），
        // 助威记录在 body.role.statistics["sr:out:cheer:<赛季首轮日期>"]。
        // 详见 docs/saltroad-season-out-cheer-protocol.md
        "saltroad_outcheer",
        // 周年庆集卡读卡：成功后回 SyncResp（body.role.linkCard[cardId].readNum）
        "linkcard_readcard",
      ],
      syncrewardresp: [
        "system_buygold",
        // 购买黄金鱼竿等通用购买（原价 600/根）
        "system_buyitem",
        "discount_claimreward",
        "card_claimreward",
        "artifact_lottery",
        "genie_sweep",
        "genie_buysweep",
        "system_signinreward",
        "dungeon_selecthero",
        "artifact_exchange",
        "hero_exchange",
        "hero_rebirth",
        // 逍遥津一次性礼包：成功后服务端回 SyncRewardResp
        "activity_commonbuygoods",
        // 兑换码兑换：成功后回 SyncRewardResp（reward[] + role.statistics["cdk:<code>_0"]）
        "system_claimcdkreward",
      ],
    };

    // 获取原始命令名（支持一对一和一对多映射）
    // 使用小写进行映射匹配，兼容服务端大小写差异
    let originalCmds = responseToCommandMap[respCmdKey];
    if (!originalCmds) {
      originalCmds = [respCmdKey]; // 如果没有映射，使用响应命令本身（小写）
    } else if (typeof originalCmds === "string") {
      originalCmds = [originalCmds]; // 转换为数组
    }

    // 查找对应的 Promise - 遍历所有等待中的 Promise（向后兼容）
    for (const [requestId, promiseData] of Object.entries(this.promises)) {
      // 检查 Promise 是否匹配当前响应的任一原始命令
      if (originalCmds.includes(promiseData.originalCmd)) {
        delete this.promises[requestId];

        // 获取响应数据，优先使用 rawData（ProtoMsg 自动解码），然后 decodedBody（手动解码），最后 body
        const responseBody =
          packet.rawData !== undefined
            ? packet.rawData
            : packet.decodedBody !== undefined
              ? packet.decodedBody
              : packet.body;

        // 附加原始命令名到响应对象
        if (responseBody && typeof responseBody === "object") {
          responseBody._originalCmd = promiseData.originalCmd;
        }

        if (packet.code === 0 || packet.code === undefined) {
          promiseData.resolve(responseBody || packet);
        } else {
          // 错误描述优先级与字段挂载见 protocolError.js
          promiseData.reject(createServerError(packet));
        }
        break;
      }
    }
  }

  /** 清理定时器 */
  _clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.sendQueueTimer) {
      clearInterval(this.sendQueueTimer);
      this.sendQueueTimer = null;
    }
  }
}

/** 默认导出 */
export default XyzwWebSocketClient;

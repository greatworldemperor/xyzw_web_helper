# L2 · 参考 · 协议命令总表

> 用途：查某个 cmd 属于哪个功能、参数与响应要点。
> ⚠️ **参数以真实抓包为准**；本表是索引，权威细节在对应活动文件与 `docs/`。
> 🔴 未在 `CommandRegistry` 注册的命令**发不出去**（见 `03-protocol-connection.md`）。

## 0. 连接与握手

| 项 | 值 |
|---|---|
| 普通连接 URL | `wss://xxz-xyzw.hortorgames.com/agent?p=<token>&e=x&lang=chinese` |
| 盐场专用连接 | `xxz-xyzw-new.../agent?p=<token>&sid2=<sid>`（sid 来自 `legion_getbattlefield.info.sid`，一次性） |
| `p=` 编码 | `{roleToken, sessId, connId, isRestore}` 四字段；`sessId=100*now+rand`，`connId=now+rand` |
| 心跳 | 连接后 3s 首发，每 5000ms，`seq=0`，`cmd=_sys/ack` |
| 消息结构 | `{cmd, body, ack, seq, time}` |
| 响应匹配 | `packet.resp === seq` → 兜底 `responseToCommandMap` |

## 1. 角色 / 基础

`role_getroleinfo`（**claim 前必须对齐首帧口径 `h5/1.89.8-wx` / `scene:""`**；返回 `role.statistics`、`role.items`、`role.book`、`battleData.version`）
`role_backclaimreward`（**进主城初始化序列的末帧 = 进城结算标记**）
`rank_getroleinfo` · `role_getfirstmonthdate` · `role_commitpassword`
`fight_startlevel`（拉 `battleData.version`）· `fight_endlevel`

## 2. 金鱼 / 消耗活动

| 命令 | 参数 | 响应关键 |
|---|---|---|
| `activity_get` | `{}` | `commonActivityInfo[ID].task`（进度唯一来源）/ `record` |
| `activity_claimtaskreward` | `{activityId, missionId}`，`missionId=(slot-1)*20+round` | 5287×N；**业务码 3200020 = 已领取** |
| `item_batchclaimboxpointreward` | `{}`（请求体 `0800`） | `Item_OpenBoxResp`，一帧兑光 |
| `item_claimboxpointreward` | `{}` | 逐档（仅 smartOpenBox 用） |
| `item_openbox` | `{itemId, number:10}` | `role.items` 实时扣减；**只认整批 10** |
| `item_openpack` | `{itemId, number≤999}` | 5287→5288；**上限 999，须分批** |
| `hero_recruit` | `{recruitType:1, recruitNumber:N}` | 1001 扣减（**只认整批 10**） |
| `artifact_lottery` | `{type:2, lotteryNumber:N, newFree:true}` | `SyncRewardResp`，1012 扣减 |
| `mail_claimallattachment` | `{category:0}` | 累积 ≥32000 才领 |
| `activity_claimweekactreward` | `{typ:2, selectRewardsMap: **Map{5=>4}**}` ⚠️key 是 BON **整数 5**，必须用 `Map`（写 `{5:4}` 会编码成字符串键 `05 01 35`，差 2 字节） | 宝箱周**达标**奖励 + 兑 4×珍珠(1013)；响应 `Activity_ClaimWeekActRewardResp`（已加 responseToCommandMap）；`statistics week:act:cr:cnt:2`。**已接批量**（`activityClaimBoxWeekMilestoneRewards`，`fd14e99d`）；字节级回归 `test/boxWeekMilestoneReward.test.js` + 复现脚本 `local-data/misc/_verify_weekact.mjs` |

## 3. 养鱼 / 图鉴

| 命令 | 参数 | 响应 cmd |
|---|---|---|
| `artifact_upgradestar` | `{heroId:-1, itemId}` | `SyncResp`（resp=seq） |
| `book_batchupgrade` | `{club:0, isArtifact:true, isSkin:false}` | `Book_BatchUpgradeResp` |
| `book_claimpointreward` | `{}` | **`Item_OpenBoxResp`** |
| `presetteam_saveteam` | `{teamId:2}` | `SaveTeamResp`（**含 items 大增量 = 服务端自动合并全背包鱼**） |
| `presetteam_getinfo` / `presetteam_saveteam` | — | 阵容读写 |

## 4. 盐场

`legion_getbattlefield` · `legion_getinfo` · `legion_getopponent{phase,battlefieldId}` · `legion_getinfobyid` · `legion_getwarrank` · `legionwar_getdetails` · `legionwar_getgoldmonthwarrank` · `saltroad_getwartype` · `saltroad_getsaltroadwartotalrank`
`war_enterbattlefield{battlefieldId,useGzip:true}` · `war_getbattlefieldinfo{battlefieldId}` · `war_teamsetbattleteam` · `war_setbattleteam` · `war_invitejointeam{targetCodeId}` · `war_ping`
**未实现**：`war_startmarch` · `war_startattackbuilding{buildingId}`(实测 20/20 成功) · `war_speedup{marchId}` · `war_adjustteampos` · `war_kickoutteam` · `war_leave` · `war_resurrect`
**🔴 禁止**：`war_startbattle`（3000070）

### 4.1 赛季淘汰赛助威（天工投票，2026-10-15 抓包实证）

| 命令 | 参数 | 响应 |
|---|---|---|
| `saltroad_getseasonoutrank` | `null` | `SaltRoad_GetSeasonOutRankResp {round, legionList[]}` |
| `saltroad_outcheer` | `{legionId:Number}` | **`SyncResp`**（`role.statistics["sr:out:cheer:<赛季首轮yyMMdd>"]`） |
| `saltroad_getoutopponent` | `{phase:"261016"}` | `SaltRoad_GetOutOpponentResp`（对战表；phase 无服务端查询接口，工具未接入） |

助威面板 = legionList 按 `sOWinCnt` 降序稳定排序取前 64；**一账号一届一次**（重复投服务端拒）。
详见 `docs/saltroad-season-out-cheer-protocol.md`。

## 5. 营地挑战

`club_getinfo` · `club_gettargetteam{targetId:Number}` · `hero_calcpowerbyteam` · `club_attack{nodeId,targetId,challengeCnt,failCnt,targetIsMirror,useItem,teamSetParams}` · `club_attackmonster{useItem,teamSetParams}` · `club_taskclaim{confId}` · `club_draw{}`
**响应映射**：`club_*` 响应命令已加入 `xyzwWebSocket.js`（只覆盖匹配，不代表发送可用）。
**计数**：`siege.attackMap[YYMMDD].attackCnt` / `.aSuccessCnt`（普通与宠物共享）。

## 6. 蟠桃

`legion_getpayloadbf` · `legion_getpayloadrecord` · `legion_getpayloadkillrecord` · `legion_getpayloadtask` · `legion_claimpayloadtask{taskId}` · `legion_claimpayloadtaskprogress{taskGroup:1|2}`
`payload_enterbf` · `payload_setbattleteam`（h5 口径被 3000070 拒） · `payload_startmarch`（请求体未抓到） · `payload_startbattle`（请求体未抓到） · `payload_ping`
`fight_startpvp{targetId}`（自动注入 `battleVersion`）
**仅注册未实测**：`legion_signup` · `legion_payloadsignup` · `league_getbattlefield` · `league_getgroupopponent` · `saltroad_getsaltroadwargrouprank`

## 7. 逍遥津

`warordertaskclaim` · `warorderrewardclaim` · `commonbuygoods` · `claimsignreward` · `getlotteryinfo` · `lottery` · `claimlotterycumulative` · `exchange`
（活动 2026-09-26 下线，源码保留）

## 8. 怪异塔

`evotower_getshareinfo` · `evotower_getsharecode` · `evotower_acceptsharebycode` · `evotower_claimreward`（**参数未知**）
`evotower_getinfo` / `evotower_readyfight` / `evotower_claimreward`（爬塔章节）

## 9. 白玉 / 预约 / 黑市 / 周活动

`activity_claimrolluppack{id:17}` · `pkroom_appoint{}`（11900050 = 已受理）
`store_purchase{}` · `store_buy{goodsId:1}` · `activity_buystoregoods{activityId,goodsIndex,buyNum}` · `collection_claimfreereward` · `discount_getdiscountinfo`
`activity_get` · `activity_buystoregoods`（黑市周 9 / 金砖 5）

## 10. 竞技场 / 竞猜 / 罐子 / 副本 / 梦境

`arena_startarea` · `arena_getareatarget`（返回 `roleList`，≤4 个） · `fight_startareaarena` · `presetteam_*`
`apex_getroleinfo` · `apex_getguesslist` · `apex_guess`（逐鹿盐山）
`saltcup26_getbetinfo` · `saltcup26_placebet`（盐杯，默认 pick=3）
`bottlehelper_stop` / `start` / `claim`
`bosstower_getinfo` / `startboss` / `startbox` · `dungeon_selecthero` · `dungeon_buymerchant`
`fight_starttower` · `mergebox_*`

## 11. 日常杂项

`system_claimhangupreward` · `study_claimreward{rewardId:1..10}` · `club_sign` · `legion_storebuygoods` · `legionStoreBuySkinCoins` · `legionmatch_rolesignup`（**俱乐部排位报名**，非盐场/蟠桃报名）
`legacy_claimhangup` · `legacy_sendgift`

## 12. 换皮闯关 / 周年庆（临时活动）

换皮闯关（每周五轮换，actId = `getTowerActId()` 按本周五推算 YYMMDD1）：
`towers_getinfo{actId}` · `towers_start{actId,towerType}` · `towers_fight{actId,towerType}`
→ `Towers_GetInfoResp`（**两层 towerData**：外层信息 + 内层六宫格 Map）/ `Towers_StartResp` / `Towers_FightResp`
（`battleData.result.isWin` 判胜负；`towerData.pass` 判通关；通关后旧活动靠 `activity_startactegame{actId+1}` 轮领）

周年庆（2026-10-16/17 临时活动，详见 `docs/anniversary-daily-boss-protocol.md`）：
`activity_warordertaskclaim{2610169,2610169XX}`（每日奖励 ×5，回 Activity_WarOrderClaimResp）
`common_claimtotalreward{2610167,261016701}`（一次性奖励，回 Common_RewardResp）
`celebrate_sign{}`（签到，**回 Celebrate_GetCelebrateInfoResp 不是 _signresp**）
`celebrate_claimfullserver{idList:[1,2]}` / `celebrate_claimpersonal{idList:[1]}`（助力/个人，回 Celebrate_ClaimResp）
`linkcard_readcard{cardId:90111,readNum:1}`（读卡，回 SyncResp）
`towers_*{actId:2610163}`（闯关，**与换皮闯关同命令不同 actId**，每 BOSS 8 层、最多 10 战）

## 装备淬炼 / 自动洗练（2026-11-13 接入批量页）

> 单号手动版：`src/components/cards/RefineHelperCard.vue`（功能中心 → 工具 → 洗练助手）。
> 批量版：`src/utils/batch/tasksAutoRefine.js` + `src/utils/quenchConstants.js`（自动洗练标签页）。
> `attrMap`(21 属性) / `partMap`(4 装备) 原先在两个 .vue 里各重复一份，现已抽到
> `quenchConstants.js`；旧组件暂未改，避免回归。

| 命令 | 请求体 | 用途 / 响应 |
|---|---|---|
| `presetteam_getinfo` | `{}` | 洗练助手取当前阵容 5 个武将；**批量版不用**，直接按 heroId 查 `role.heroes` |
| `role_getroleinfo` | `{}`（注册默认体含首帧口径） | `role.heroes[heroId].equipment[part].quenches` + `role.items["1022"/"1023"].quantity` |
| `equipment_confirm` | `{heroId, part, quenchId:0, quenches}` | 存在 `attrNum>50 && !isLocked` 的孔位时**必须先发**取 `seed`（三种响应格式兜底） |
| `equipment_quench` | `{heroId, part, quenchId:0, quenches, seed, skipOrange:false}`，超时 15000 | 执行淬炼；响应回读 `equipment` / `role.heroes[..].equipment[part]` / `quenches` + `role.items` |
| `equipment_updatequenchlock` | `{heroId, part, slot, isLocked}` | Unlock 需先 `role_commitpassword`；**自动洗练刻意不调用** |
| `role_commitpassword` | `{password, passwordType:1}` | 二级密码，仅解锁孔位前置 |
| `equipment_getquenchlog` | — | 只存在于 `source/4.js` 游戏源码快照，**工具侧未注册，发不出去** |

**关键字段**：`quenches` 是孔位对象，每项 `{attrId, attrNum, isLocked|locked, colorId}`；
`colorId` 1..6 = 白/绿/蓝/紫/橙/红（>=5 为高品质）；`quenchTimes` 累计次数；
武器(part=1) `quenchAttackExt`、头冠(3) `quenchDefenseExt`、其余 `quenchHpExt`；
`part=1` 淬炼要求 `level >= 4000`。孔位最多 5 个、属性共 21 种（`public/answer.json` 题库佐证）。

**资源**：白玉 `1022`、彩玉 `1023`。每次淬炼按 **100 白玉**计（master 口径）；
**存在锁定孔位时服务端会额外扣彩玉**，所以自动洗练遇到锁定孔位整件装备跳过、绝不解锁。

**响应映射**：`xyzwWebSocket.js` 的 `responseToCommandMap` 原本只有
`equipment_quenchresp: "equipment_quench"`；2026-11-13 补了
`equipment_confirmresp: "equipment_confirm"`。`equipment_updatequenchlockresp` /
`role_commitpasswordresp` 仍未登记（靠 `resp===seq` 兜底，批量版不用这两条）。

**自动洗练口径（master 2026-11-13 拍板）**：
- 命中 = 任一孔 `attrId == 目标` 且 `attrNum >= 玩家指定百分比`（数值阈值必填，null/0 一律拒绝）；
- 白玉 `>400000` 才启动（**仅启动门槛**，代表有能力跑满 4000 次），不足跳过该角色；
  运行中只守「角色总预算 4000 次」+「余额 >= 100」双闸门，**不再守 40 万底线**；
- 4000 次是**角色总预算**，武器/铠甲/头冠/坐骑四件共享，命中即停、剩余留给下一件；
- 装备有锁定孔位 / 无孔位 / 武器等级 <4000 → 跳过该件；无该武将 → 跳过该角色；
- 账号间**严格顺序执行、不并发**，帧间隔由玩家设定（默认 350ms）；自由模板恒跳过该任务
  （其有界并发调度与顺序语义冲突），入口只在批量页「自动洗练」标签页；
- 连续 3 次响应无孔位数据或请求失败 → **角色级中止**（单号版 `executeQuench` 返回 null
  仍递归空转，且 `getEquipFromResult` 会拿旧装备兜底，批量版两条都刻意不照搬）。

## 13. 已确认的业务错误码

| 码 | 含义 |
|---|---|
| `400340` | 限流（开箱/招募等，IP 维度、各命令独立额度）→ 统一弹窗 + 5s 重试 + 15min 上限 |
| `400312` / `200400` / `429` / `12400000` | 限流/请求过频 |
| `3200020` | 金鱼 claim：**奖励已领取**（正常业务拒绝） |
| `200020` | 目标不可查/会话异常（非当天 oppoMap 键、账号级 token 会话等）→ **可致"全帧入队挂死"** |
| `3000070` | 平台口径拦截（盐场 PVP、蟠桃 setbattleteam） |
| `11900050` | 预约比赛：**已受理**（非失败） |
| `12200020` | 爬塔：需先补领 evotower 章节奖励 |
| `12200090` / `12200100` | 见 `src/utils/protocolError.js` |
| `800080` | 推关：轻方案合成结果被拒 |
| `400340`（挂机/加钟） | 视为限流，1s 间隔最多重试 100 次 |
| **`200060`** | **金砖数量不足**（买竿 `system_buyitem` 超出余额；2026-10-01 38号战士实测） |
| **`400010`** | **物品数量不足**（英雄升星 `hero_heroupgradestar` 材料不够 → 升星链无产出） |
| **`600010`** | **图鉴等级已达上限**（`book_upgrade`，正常终止不是错） |
| **`600020`** | **不满足图鉴升级条件**（`book_claimpointreward`） |
| **`2300100`** | **没有权限**（init 序列里如 `legion_applylist`，可忽略） |
| **`200160`** | **模块未开启**（如 `apex_getroleinfo`，可忽略） |

> 📌 **诊断日志格式区分（2026-10-01 踩坑）**：`local-data/**/*.jsonl` 有两种，工具不通用：
> - **runtime 抓包**：`{"id":..,"source":"iframe","event":"ws:send","payload":{...frame:base64...}}`
>   → 用 `local-data/goldenfish/_gf.mjs <file> cmds|sends|struct|grep`；
> - **连接诊断（批量页「导出诊断」）**：`{"t":..,"tokenId":"..","kind":"ws.send|ws.resp|ws.resp.err","cmd":..,"params"/"body"/"code"/"err"}`
>   → 用 `local-data/_dump_diag.mjs <file>`（`_gf.mjs` 对它**恒返回 0 帧**，别误判成"文件坏了"）。

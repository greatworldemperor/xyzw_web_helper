# L2 · 机巧化龙（临时活动换皮第 2 期；首期「有凤来仪」2026-11-13 / 11-19 收尾）

> 🔴 **2026-12-12 换皮轮换**：有凤来仪 → 机巧化龙。协议命令集与响应结构完全同构，
> 按钮名同步改为「机巧化龙·一键全套」「机巧化龙·收尾」，两个模块的常量已更新。
> 本期证据：`local-data/youfenglaiyi/jiqiaohualong/xyzw-runtime-wss-2026-12-12T10-36-05-343Z.jsonl`
> （157 帧 / SEND 61，9724服 世界国皇帝-0-130301444，SEND **58/58 逐字节精确、0 失败**）
>
> **换皮偏移规律**（下期轮换直接套用）：
> - 活动 ID **+980**：2611131(战令)→2612111、2611135(签到)→2612115、
>   2611133(兑换B)→2612113、2611134(礼包)→2612114、2611136(兑换A)→2612116（推测）
> - goodsId **+98000**：26111341→26121141 ✓实证、261113606→261211606（推测）、
>   261113302→261211302（推测）
> - 道具 ID **+4**：5294(积分)→5298、5295(券)→5299、5296(A材料)→5300、5297(B材料)→5301
> - 累计奖档位**无固定偏移**（每期配置）：68 → 72~82 → 本期 135~138
> - 🔴 **补签到 `patchDay:1` = 补昨天、`patchDay:0` = 当天**（12-12 实证 master 漏签场景，
>   抓包顺序先 1 后 0，已签天数 benign 拒绝）⇒ 一键全套签到固定发两条
> - 战令任务 missionId = actId×100+序号 同构（本期实证领 101~105/142/143）

> 一键全套：`src/utils/batch/tasksYoufengLaiyi.js`（按钮「机巧化龙·一键全套」，2026-11-13 首期接入）
> 收尾：`src/utils/batch/tasksYoufengFinish.js`（按钮「机巧化龙·收尾」，2026-11-19 首期接入；
>   本期战令从「单条 261113151」改为**按状态领取**，兑换B 2612113 实证、兑换A 2612116 同构推测）
> 历史抓包：`local-data/youfenglaiyi/youfenglaiyi.jsonl`（89 帧，首期一键全套）
>   · `local-data/youfenglaiyi/xyzw-runtime-wss-2026-11-19T15-29-30-052Z.jsonl`（107 帧，首期收尾）
> 测试：`test/youfengLaiyi.test.js` · `test/youfengFinish.test.js`（已同步本期 ID）
> UI：批量页「临时活动」tab 两个按钮 + 自由模板「临时活动」分组两个任务；**两者独立并存**。
> 状态：✅ 已接线；**未实机跑批**，上线前建议单号试跑一次

## 一、活动 ID（前缀 `261113x`，抓包实证）

| 动作 | 命令 | 参数 | 产出 |
|---|---|---|---|
| 每日签到 | `activity_claimsignreward` | `{activityId:2611135, patchDay:0}` | 券 5295 ×10 |
| 免费礼包 | `activity_commonbuygoods` | `{goodsId:26111341}` | 券 5295 ×1 |
| 战令查询 | `activity_warorderget` | `{actId:2611131}` | `complete` / `taskClaimed` / `rewardClaimed` |
| 战令任务 | `activity_warordertaskclaim` | `{actId:2611131, missionId}` | 积分 5294 ×500（每日）/ ×800（周 142） |
| 战令等级奖 | `activity_warorderrewardclaim` | `{actId:2611131}` | 券 5295 ×2~3 + 金币 10002 ×200；每帧推进一档 |
| 抽奖 | `activity_lottery` | `{times:1\|10}` | 扣券 5295；响应带回余券 + `lotteryNum` |
| 抽奖状态 | `activity_getlotteryinfo` | `{}` | `boxPackIdList`（本期为空） |
| 累计抽奖奖 | `activity_claimlotterycumulative` | `{id:68}` | 券 5295 ×1 |
| 折扣商店 | `discount_getdiscountinfo` | `{}` | 仅查询，本工具不做 |

**道具**：`5295` 抽奖券、`5294` 战令积分、`5296/5297` 抽奖碎片（pack `2611132`）、`10002` 金币。
**战令 missionId** = `actId×100 + 序号`：每日 `01~05`（`261113101~105`）、周任务 `41~59`（`261113141~159`）。
抓包里实际领过 `101/102/103/104/105/142`；`141` 的 `complete` 恒为 0（未达成）。
🔴 `complete` / `taskClaimed` / `rewardClaimed` 的键是 **missionId / 档位 ID 的字符串**（BON map 解码即如此）。

## 二、关键闭环（🔴 必须多轮，跑一遍会漏）

抽奖推进战令 `complete`：抽 1 次后 `103/104/105` 与 `142~159` 全从 0 变 1，十连后变 11
→ 解锁更多任务 → 涨 5294 → 解锁等级奖励（`rewardClaimed` 1281→1282→1283）→ 又产券 → 再抽。

实现按「战令任务 → 等级奖励 → 累计抽奖奖 → 抽奖抽干」反复转，**整轮零进展才停**（上限 8 轮）。
与逍遥津 `XIAOYAOJIN_ALL_ROUNDS_MAX` 是同一个模型。

## 三、实现口径（master 2026-11-13 拍板）

- **一个按钮「有凤来仪·一键全套」**，不再拆细；自由模板里同名单任务。
- **全部旧临时活动入口屏蔽**：页面 tab 7 个旧按钮（赛季淘汰赛助威 + 周年庆 6 个）
  用 `v-if="false"` 整块保留但不渲染；`flexibleTemplate.js` 的 7 个旧 `batchTask` 摘除。
  源码模块（`tasksSeasonOutCheer` / `tasksAnnDaily` / `tasksAnnBoss` / `tasksAnnWeek`）与测试**全部保留**，
  下期轮换只需改回 `v-if` + 恢复任务项。
- 券余额以服务端响应的 `role.items["5295"].quantity` **绝对快照**为准（起始读一次 `role_getroleinfo`），
  不用 `reward[]` 累加 —— 抓包里累计奖响应给的是 `quantity:4` 这种快照。
- 抽奖 **十连优先、尾数逐张单抽**（`times` 只发 1 或 10，二者抓包实证）。
- 累计抽奖奖档位只实证 `id=68`（累计 11 抽时领）→ 以 68 为中心**双向宽扫**，
  **连续 3 档不可领即停**；已领 id 跨轮累积避免重发，失败档下轮抽奖次数涨上来后还会再试。
  ⚠️ 不能用逍遥津那种「从 1 起扫、遇第一个失败即 break」——本期最小档位未知，会先撞一堆不存在的档并漏掉 68。
- 战令任务只领 `complete>=1 && !taskClaimed` 的（不发无效帧）；已领 / 未达成 / 未开放 /
  `200020` 全算 benign；限流 `400340` 立即停本账号；超时/断连走「刷新 Token + 重建 WSS」重发。
- 连接生命周期与其它临时活动同口径：`ensureConnection` → `finally close + releaseSlot`。
- 帧间隔 350ms，可由 deps `youfengActionDelayMs` 注入 0 供测试加速。

## 四、零协议层改动

9 个命令与响应映射**项目里全部已注册**（逍遥津 / 周年庆沉淀），见
`src/utils/xyzwWebSocket.js` `registerDefaultCommands()` 与 `responseToCommandMap`：

| 命令 | 响应映射 |
|---|---|
| `activity_claimsignreward` | `activity_rewardresp`（数组，含签到） |
| `activity_commonbuygoods` | `syncrewardresp`（数组，含一次性礼包） |
| `activity_warorderget` | `activity_warordergetresp` |
| `activity_warordertaskclaim` / `activity_warorderrewardclaim` | `activity_warorderclaimresp`（数组） |
| `activity_lottery` | `activity_lotteryresp` |
| `activity_getlotteryinfo` | `activity_getlotteryinforesp` |
| `activity_claimlotterycumulative` | `activity_claimlotterycumulativeresp` |
| `role_getroleinfo` | 既有 |

⚠️ `local-data/_check_registry.mjs` 在本机 node 下会因 `@/stores` 别名解析不了而报错
（`ERR_MODULE_NOT_FOUND`），这是脚本自身限制；本次未改任何命令，改用静态核查上表即可。

## 五、验证记录（2026-11-13）

- 抓包解码：`decode_capture.mjs --out` → 89 帧；`verify_roundtrip.mjs --dir send` → 精确 38 / 失败 0。
- 语法：`node --check` 三个改动 js 全过；SFC `_check_sfc.mjs` → `parse errors=0` / `compileScript ok, bindings=619` / `compileTemplate errors=0`。
- 单测：`node --test test/youfengLaiyi.test.js` → 6/6 通过（含 3 轮闭环收敛断言）。
- 构建：`vite build --outDir <全新目录> --minify false`（⚠️ 别对已有产物目录加 `--emptyOutDir`，
  会被 WorkBuddy safe-delete 保护拦下，报 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`，不是代码问题）。

## 六、收尾阶段（2026-11-19 新按钮「有凤来仪·收尾」）

抓包 `xyzw-runtime-wss-2026-11-19T15-29-30-052Z.jsonl`（107 帧 / SEND 47，
9738服 momo381-1，SEND **39/39 逐字节精确、0 失败**）。master 手动操作的实证时序：

| # | 命令 | 参数 | 产出 |
|---|---|---|---|
| ① | `activity_claimlotterycumulative` | **id 72~82 连续 11 档** | 券 5295 ×1~2 + 材料 5297 ×2~5；id 77/82 额外 1013 ×5 |
| ② | `activity_lottery` | 10,1,1,1,1 | 券 14→0，lotteryNum 103→107 |
| ③ | `activity_claimlotterycumulative` | id 82（抽奖后解锁） | 券 ×2 + 5297 ×5 + 1013 ×5 |
| ④ | `warorderget`→`taskclaim{261113151}`→`rewardclaim` | 各 1 帧 | 5294 ×800；等级奖给券 ×1 |
| ⑤ | `fight_endlevel{levelId:4884,…}`→`fight_startlevel{}` | — | 金币 438400 + 道具 2001 ×1 |
| ⑥ | `activity_exchange{2611136,261113606,2}` | 2 份 | 1023 ×20（耗 5296 ×2，每份 1 个） |
| ⑦ | `activity_lottery` | 1,1,1 | lotteryNum 108→110 |
| ⑧ | `activity_exchange{2611133,261113302,9}` | 9 份 | 15001 ×45000（耗 5297 ×45，每份 5 个） |
| ⑨ | `fight_endlevel{4885}`→`fight_startlevel{}` | — | 金币 438500 + 道具 2002 ×1 |

**关键结论**：
- 🔴 战令**只领 151**：快照里 `141~150` 已领，`152~159` 虽 complete=107 但门槛更高会拒。
- 累计奖起点是 **72**（不是一键全套里的 68）——后期档位随抽奖次数解锁而递增。
- 兑换份数按材料余额算：A = `floor(5296/1)`，B = `floor(5297/5)`；抓包实证 A×2 / B×9。
- **打关卡刻意不自动化**：抓包里 `fight_endlevel`（带 32 位 outputCode）**先于** `fight_startlevel`，
  当前关 battleData 在抓包窗口外拿不到；项目虽有 `src/utils/pushLevel/` 能合成战报，
  但顺序对不上、且属真实战斗提交（失败卡进度）。**打关卡保持手动**，文案已注明。

实现：`tasksYoufengFinish.js` 全程用 `role.items` 绝对快照纠正券/材料余额，
兑换按余额算份数、0 材料跳过；已领累计档跨轮累积不重发。原「一键全套」模块与按钮**一行未动**。

## 七、活动结束清理（按先例）

移除页面「临时活动」tab 的两个 `n-space` + `flexibleTemplate.js` 的两个任务项；
`tasksYoufengLaiyi.js` / `tasksYoufengFinish.js` / 本文档 / 两份测试保留作历史。
下期轮换：改 `tasksYoufengLaiyi.js` 顶部常量（一键全套）与 `tasksYoufengFinish.js` 顶部常量
（累计奖起点 / 战令 151 / 兑换 activityId·goodsId·成本）即可。

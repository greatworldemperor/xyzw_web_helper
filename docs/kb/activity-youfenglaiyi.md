# L2 · 有凤来仪（临时活动，2026-11-13）

> 实现：`src/utils/batch/tasksYoufengLaiyi.js`（单按钮「一键全套」）
> 抓包：`local-data/youfenglaiyi/youfenglaiyi.jsonl`（runtime-analysis jsonl 89 帧 / SEND 42，
> 9736服 野副主任-2-436671995；`mail_*` 6 帧是穿插领的邮件奖励，与本活动无关）
> 解码：skill `xyzw-protocol-re` 全量解码 + SEND 逐字节复现 **38/38 精确、0 失败**
> （另 4 帧是 1 字节明文心跳，属预期）
> 测试：`test/youfengLaiyi.test.js`（6 例：常量 / 纯函数 / 多轮闭环收敛）
> UI：批量页「临时活动」tab 单按钮 + 自由模板「临时活动」分组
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

## 六、活动结束清理（按先例）

移除页面「临时活动」tab 的新 `n-space` + `flexibleTemplate.js` 的任务项；
`tasksYoufengLaiyi.js` / 本文档 / `test/youfengLaiyi.test.js` 保留作历史。
下期轮换：改 `tasksYoufengLaiyi.js` 顶部常量（签到 ID / goodsId / 战令 actId / 券 ID /
累计档中心 ID / 任务序号范围）即可。

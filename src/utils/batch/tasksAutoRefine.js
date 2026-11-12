import {
  ATTR_MAP,
  PART_MAP,
  EQUIP_PARTS,
  WHITE_JADE_ITEM_ID,
  MIN_JADE_TO_START,
  MAX_QUENCH_PER_ROLE,
  QUENCH_JADE_COST,
  WEAPON_MIN_LEVEL,
  MAX_CONSECUTIVE_FAILURES,
  PROGRESS_LOG_EVERY,
  QUENCH_CMD_TIMEOUT_MS,
  getItemQuantity,
  hasLockedSlot,
  hasHighAttrSlot,
  hasTargetAttr,
  extractSeedFromConfirm,
  parseEquipFromQuenchResp,
  readJadeFromResp,
  normalizeAutoRefineConfig,
  summarizeAutoRefineResults,
} from "../quenchConstants.js";

/**
 * 批量页「自动洗练」标签页的执行器。
 *
 * 与现有洗练助手（单号手动版）的区别：
 *  - 按 heroId 在 role_getroleinfo 里查武将，没有就跳过角色（不看当前阵容）；
 *  - 白玉 > 40 万只是启动门槛；运行中靠「角色总预算 4000 次 + 余额 >= 单次消耗」双闸门；
 *  - 每件装备开洗前检查锁定孔位，有则整件跳过（绝不解锁，避免服务端扣彩玉 1023）；
 *  - 命中 = attrId 相同且 attrNum >= 玩家指定百分比，命中即停，剩余预算留给下一件；
 *  - 响应拿不到新孔位数据时不沿用旧数据（会死循环），计入连续失败，超限即停；
 *  - 账号之间 for...of 严格串行，不并发（master 2026-11-13 口径）。
 */
export function createTasksAutoRefine(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    connectionQueue,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    autoRefineHeroId,
    autoRefineAttrId,
    autoRefineAttrValue,
    autoRefineFrameDelay,
  } = deps;

  const log = (text, type = "info") =>
    addLog({ time: new Date().toLocaleTimeString(), message: text, type });

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const send = (tokenId, cmd, params) =>
    tokenStore.sendMessageWithPromise(
      tokenId,
      cmd,
      params,
      QUENCH_CMD_TIMEOUT_MS,
    );

  /** 单个角色：拿到连接之后的全流程，返回汇总行 */
  const runRole = async ({ tokenId, name, config }) => {
    const row = {
      name,
      status: "completed",
      reason: "",
      quenchCount: 0,
      parts: [],
    };

    const roleInfo = await send(tokenId, "role_getroleinfo", {});
    const role = roleInfo?.role || roleInfo;
    const startJade = getItemQuantity(role?.items, WHITE_JADE_ITEM_ID);

    // 门槛只在这里判一次：白玉必须「超过」40 万
    if (!(startJade > MIN_JADE_TO_START)) {
      row.status = "skipped";
      row.reason = `白玉 ${startJade} 未超过 ${MIN_JADE_TO_START}（启动门槛）`;
      log(`${name} ${row.reason}，跳过该角色`, "warning");
      return row;
    }

    const heroes = role?.heroes || {};
    const hero = heroes[String(config.heroId)] ?? heroes[Number(config.heroId)];
    if (!hero) {
      row.status = "skipped";
      row.reason = `无武将 ${config.heroId}，跳过该角色`;
      log(`${name} ${row.reason}`, "warning");
      return row;
    }

    let jade = startJade;
    let budget = MAX_QUENCH_PER_ROLE;
    let consecutiveFailures = 0;
    // 协议层异常（连续拿不到孔位数据 / 请求连续失败）是角色级的：
    // 一旦触发就整个角色停，剩余装备不再发帧，避免每件装备各浪费一次白玉。
    let abortReason = "";
    const targetText = `${ATTR_MAP[config.attrId]} >= ${config.attrValue}`;
    log(
      `${name} 白玉 ${startJade}，开始洗武将 ${config.heroId} 的四件装备，目标 ${targetText}`,
    );

    for (let index = 0; index < EQUIP_PARTS.length; index += 1) {
      // 预算耗尽 / 用户停止 / 协议层中止：剩余装备统一记为「未达成」
      if (shouldStop.value || budget <= 0 || abortReason) {
        const reason =
          abortReason ||
          (shouldStop.value
            ? "用户停止"
            : `角色 ${MAX_QUENCH_PER_ROLE} 次预算已耗尽`);
        for (const restPart of EQUIP_PARTS.slice(index)) {
          row.parts.push({ part: restPart, status: "miss", used: 0, reason });
        }
        log(`${name} ${reason}，剩余装备不再洗练`, "warning");
        break;
      }

      const part = EQUIP_PARTS[index];
      const partName = PART_MAP[part];
      const equipMap = hero.equipment || {};
      let equip = equipMap[String(part)] ?? equipMap[Number(part)];

      if (!equip?.quenches) {
        row.parts.push({
          part,
          status: "skipped",
          used: 0,
          reason: "无淬炼孔位",
        });
        log(`${name} ${partName}：无淬炼孔位，跳过`, "warning");
        continue;
      }
      if (part === 1 && !(Number(equip.level) >= WEAPON_MIN_LEVEL)) {
        row.parts.push({
          part,
          status: "skipped",
          used: 0,
          reason: `武器等级 ${equip.level ?? 0} < ${WEAPON_MIN_LEVEL}`,
        });
        log(`${name} ${partName}：武器等级不足 ${WEAPON_MIN_LEVEL}，跳过`, "warning");
        continue;
      }
      if (hasLockedSlot(equip.quenches)) {
        row.parts.push({
          part,
          status: "skipped",
          used: 0,
          reason: "存在锁定孔位（避免消耗彩玉）",
        });
        log(
          `${name} ${partName}：存在锁定孔位，整件跳过（不解锁、不消耗彩玉）`,
          "warning",
        );
        continue;
      }
      if (hasTargetAttr(equip.quenches, config.attrId, config.attrValue)) {
        row.parts.push({ part, status: "already", used: 0, reason: "" });
        log(`${name} ${partName}：已有目标属性，无需洗练`, "success");
        continue;
      }

      let used = 0;
      let hit = false;
      let stopReason = "";

      while (budget > 0 && !shouldStop.value) {
        if (jade < QUENCH_JADE_COST) {
          stopReason = `白玉余额 ${jade} 不足单次消耗 ${QUENCH_JADE_COST}`;
          break;
        }

        try {
          // 高属性未锁孔位 → 先确认取 seed，否则高属性可能被覆盖 / 服务端拒绝
          let seed = 0;
          if (hasHighAttrSlot(equip.quenches)) {
            const confirmResult = await send(tokenId, "equipment_confirm", {
              heroId: config.heroId,
              part,
              quenchId: 0,
              quenches: equip.quenches,
            });
            seed = extractSeedFromConfirm(
              confirmResult,
              config.heroId,
              part,
            );
          }

          const resp = await send(tokenId, "equipment_quench", {
            heroId: config.heroId,
            part,
            quenchId: 0,
            quenches: equip.quenches,
            seed,
            skipOrange: false,
          });

          budget -= 1;
          used += 1;
          row.quenchCount += 1;

          const jadeFromResp = readJadeFromResp(resp);
          jade =
            jadeFromResp != null
              ? jadeFromResp
              : jade - QUENCH_JADE_COST;

          const nextEquip = parseEquipFromQuenchResp(
            resp,
            config.heroId,
            part,
            equip,
          );
          if (!nextEquip?.quenches) {
            consecutiveFailures += 1;
            log(
              `${name} ${partName} 第 ${used} 次响应无孔位数据（${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}）`,
              "warning",
            );
            if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
              abortReason = "连续多次响应无孔位数据，停止以防空转";
              stopReason = abortReason;
              break;
            }
          } else {
            consecutiveFailures = 0;
            equip = nextEquip;
            if (hasLockedSlot(equip.quenches)) {
              stopReason = "淬炼后出现锁定孔位，停止该装备以避免彩玉消耗";
              break;
            }
            if (
              hasTargetAttr(equip.quenches, config.attrId, config.attrValue)
            ) {
              hit = true;
              break;
            }
          }
        } catch (error) {
          consecutiveFailures += 1;
          log(
            `${name} ${partName} 第 ${used + 1} 次请求异常：${error?.message || String(error)}（${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}）`,
            "warning",
          );
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            abortReason = "连续多次请求失败，停止以防空转";
            stopReason = abortReason;
            break;
          }
        }

        if (used % PROGRESS_LOG_EVERY === 0) {
          log(
            `${name} ${partName} 已洗 ${used} 次，剩余预算 ${budget}，白玉 ${jade}`,
          );
        }
        if (config.frameDelay > 0) await sleep(config.frameDelay);
      }

      if (!hit && !stopReason) {
        stopReason = shouldStop.value ? "用户停止" : "预算或余额耗尽";
      }
      row.parts.push({
        part,
        status: hit ? "hit" : "miss",
        used,
        reason: hit ? "" : stopReason,
      });
      log(
        `${name} ${partName}：${hit ? "命中目标属性" : "未达成"}，本件 ${used} 次${hit ? "" : `（${stopReason}）`}`,
        hit ? "success" : "warning",
      );
    }

    return row;
  };

  const autoRefine = async () => {
    const config = normalizeAutoRefineConfig({
      heroId: autoRefineHeroId?.value,
      attrId: autoRefineAttrId?.value,
      attrValue: autoRefineAttrValue?.value,
      frameDelay: autoRefineFrameDelay?.value,
    });
    if (!config.ok) {
      message.warning(config.error);
      return;
    }
    if (selectedTokens.value.length === 0) {
      message.warning("请先勾选角色");
      return;
    }
    if (isRunning.value) {
      message.warning("已有任务正在执行，请先停止");
      return;
    }

    isRunning.value = true;
    shouldStop.value = false;
    const batchTokenIds = [...selectedTokens.value];
    batchTokenIds.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });
    const rows = [];
    log(
      `=== 自动洗练开始：${batchTokenIds.length} 个角色，顺序执行（不并发），帧间隔 ${config.frameDelay}ms，目标 ${ATTR_MAP[config.attrId]} >= ${config.attrValue}，单角色预算 ${MAX_QUENCH_PER_ROLE} 次 ===`,
    );

    // master 口径：账号之间严格顺序执行，不用 Promise.all
    for (const tokenId of batchTokenIds) {
      if (shouldStop.value) break;
      const token = tokens.value.find((item) => item.id === tokenId);
      const name = token?.name || tokenId;
      tokenStatus.value[tokenId] = "running";
      if (currentRunningTokenId) currentRunningTokenId.value = tokenId;

      try {
        await ensureConnection(tokenId);
        const row = await runRole({ tokenId, name, config });
        rows.push(row);
        // 「跳过」在 tokenStatus 里也算完成，否则进度条会停在 99%
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        const reason = error?.message || String(error);
        rows.push({
          name,
          status: "failed",
          reason,
          quenchCount: 0,
          parts: [],
        });
        tokenStatus.value[tokenId] = "failed";
        log(`${name} 自动洗练失败：${reason}`, "error");
      } finally {
        try {
          tokenStore.closeWebSocketConnection(tokenId);
        } catch (error) {
          log(`${name} 关闭连接异常：${error?.message || String(error)}`, "warning");
        }
        try {
          releaseConnectionSlot();
        } catch (error) {
          log(`${name} 释放连接槽位异常：${error?.message || String(error)}`, "warning");
        }
        log(
          `${name} 连接已关闭（队列：${connectionQueue?.active ?? "-"} / ${batchSettings?.maxActive ?? "-"}）`,
        );
      }
    }

    isRunning.value = false;
    if (currentRunningTokenId) currentRunningTokenId.value = null;
    const summary = summarizeAutoRefineResults(rows);
    log(summary.text, "success");
    message.success("自动洗练结束");
  };

  return { autoRefine };
}

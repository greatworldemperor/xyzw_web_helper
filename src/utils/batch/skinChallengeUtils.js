const skinChallengeTargetTypes = [1, 2, 3, 4, 5, 6];

export const skinChallengeTargetOptions = skinChallengeTargetTypes.map(
  (targetType) => ({
    label: `BOSS ${targetType}`,
    value: targetType,
  }),
);

export const defaultSkinChallengeTargets = [];

export const normalizeSkinChallengeTargets = (value) => {
  if (!Array.isArray(value)) return [...defaultSkinChallengeTargets];

  return [
    ...new Set(
      value
        .map((targetType) => Number(targetType))
        .filter((targetType) => skinChallengeTargetTypes.includes(targetType)),
    ),
  ].sort((firstType, secondType) => firstType - secondType);
};

export const selectSkinChallengeTargets = (
  openTowerTypes,
  selectedTargetTypes,
  isTowerCleared,
) => {
  const selectedTargets = new Set(
    normalizeSkinChallengeTargets(selectedTargetTypes),
  );

  const openUnclearedTypes = (
    Array.isArray(openTowerTypes) ? openTowerTypes : []
  ).filter((towerType) => !isTowerCleared(towerType));

  // 未指定目标时默认挑战今日全部开放且未通关的 BOSS（2026-12-25 抓包排障结论：
  // 旧版空选择返回 [] 导致「未指定今日开放的BOSS，跳过挑战」，一键任务空跑）
  if (selectedTargets.size === 0) return openUnclearedTypes;

  return openUnclearedTypes.filter((towerType) =>
    selectedTargets.has(Number(towerType)),
  );
};
<template>
  <div class="batch-daily-tasks">
    <div class="main-layout">
      <!-- Left Column -->
      <div class="left-column">
        <!-- Header -->
        <div
          class="page-header"
          style="
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 8px 12px;
            background-color: #f8f9fa;
            border-radius: 8px;
            border: 1px solid #e9ecef;
          "
        >
            <n-button
              type="primary"
              @click="startBatch"
              :disabled="isRunning || selectedTokens.length === 0"
              size="medium"
            >
              {{ isRunning ? "执行中..." : "开始执行" }}
            </n-button>
            <n-button
              @click="stopBatch"
              :disabled="!isRunning"
              type="error"
              size="medium"
            >
              停止
            </n-button>
            <n-button
              @click="openTemplateManagerModal"
              type="info"
              size="medium"
            >
              旧任务模板
            </n-button>
            <n-button
              @click="openFlexibleTemplateManager"
              type="primary"
              secondary
              size="medium"
            >
              自由模板
            </n-button>
            <n-button @click="openBatchSettings" type="default" size="medium">
              <template #icon>
                <n-icon>
                  <Settings />
                </n-icon>
              </template>
              设置
            </n-button>
          </div>

        <!-- Token Selection -->
        <n-card title="账号列表" class="token-list-card">
          <div style="margin-bottom: 16px">
            <!-- 分组管理和选择 -->
            <n-space vertical style="width: 100%">
              <!-- 分组选择部分 -->
              <div
                v-if="tokenGroups.length > 0"
                class="group-selection-section"
              >
                <div
                  style="
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-bottom: 12px;
                  "
                >
                  <label style="font-weight: 500; color: #333">分组选择</label>
                  <n-button
                    size="small"
                    type="error"
                    text
                    @click="clearAllGroupSelection"
                  >
                    一键清除所有分组选择
                  </n-button>
                </div>
                <div style="display: flex; gap: 8px; flex-wrap: wrap">
                  <div
                    v-for="group in tokenGroups"
                    :key="group.id"
                    @click="toggleGroupSelection(group.id)"
                    :style="{
                      padding: '8px 12px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      backgroundColor: isGroupSelected(group.id)
                        ? group.color
                        : 'transparent',
                      border: `2px solid ${group.color}`,
                      color: isGroupSelected(group.id) ? 'white' : group.color,
                      fontWeight: isGroupSelected(group.id) ? '600' : '400',
                      transition: 'all 0.3s ease',
                      userSelect: 'none',
                    }"
                  >
                    {{ group.name }} ({{
                      getValidGroupTokenIds(group.id).length
                    }})
                  </div>
                </div>
              </div>

              <!-- 分组管理按钮 -->
              <div
                style="
                  display: flex;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <n-space size="small">
                  <n-button
                    type="info"
                    size="small"
                    @click="showGroupManageModal = true"
                  >
                    管理分组
                  </n-button>
                  <n-button size="small" @click="exportGroupsFromBatch">
                    导出分组
                  </n-button>
                </n-space>
                <span
                  v-if="selectedGroups.length > 0"
                  style="font-size: 12px; color: #86909c"
                >
                  已选择 {{ selectedGroups.length }} 个分组，包含
                  {{ selectedTokens.length }} 个账号
                </span>
              </div>
            </n-space>
          </div>

          <!-- 排序按钮组 -->
          <div class="sort-buttons" style="margin-bottom: 12px">
            <n-space align="center">
              <n-button-group size="small">
                <n-button
                  @click="toggleSort('name')"
                  :type="sortConfig.field === 'name' ? 'primary' : 'default'"
                >
                  名称 {{ getSortIcon("name") }}
                </n-button>
                <n-button
                  @click="toggleSort('server')"
                  :type="sortConfig.field === 'server' ? 'primary' : 'default'"
                >
                  服务器/角色ID {{ getSortIcon("server") }}
                </n-button>
                <n-button
                  @click="toggleSort('createdAt')"
                  :type="
                    sortConfig.field === 'createdAt' ? 'primary' : 'default'
                  "
                >
                  创建时间 {{ getSortIcon("createdAt") }}
                </n-button>
                <n-button
                  @click="toggleSort('lastUsed')"
                  :type="
                    sortConfig.field === 'lastUsed' ? 'primary' : 'default'
                  "
                >
                  最后使用 {{ getSortIcon("lastUsed") }}
                </n-button>
              </n-button-group>
            </n-space>
          </div>

          <div class="status-selection-buttons" style="margin-bottom: 12px">
            <n-space align="center" :wrap="true">
              <span style="font-size: 13px; color: #86909c">按状态选择：</span>
              <n-button-group size="small">
                <n-button
                  v-for="option in statusSelectionOptions"
                  :key="option.value"
                  :type="option.type"
                  :disabled="isRunning"
                  @click="selectTokensByStatus(option.value)"
                >
                  {{ option.label }}
                </n-button>
              </n-button-group>
              <n-button
                size="small"
                type="warning"
                secondary
                :disabled="isRunning || !hasTokenStatus"
                @click="clearTokenStatuses"
              >
                清空状态
              </n-button>
              <n-button
                size="small"
                type="primary"
                secondary
                :disabled="isRunning || selectedTokens.length < 2"
                :title="selectedTokens.length < 2 ? '勾选 2 个及以上可用' : `对选中的 ${selectedTokens.length} 个账号批量设置`"
                @click="openBatchTokenSettings"
              >
                批量角色设置
              </n-button>
            </n-space>
          </div>

          <n-space vertical>
            <n-checkbox
              :checked="isAllSelected"
              :indeterminate="isIndeterminate"
              @update:checked="handleSelectAll"
            >
              全选
            </n-checkbox>
            <n-checkbox-group v-model:value="selectedTokens">
              <n-grid
                :x-gap="12"
                :y-gap="8"
                :cols="batchSettings.tokenListColumns"
              >
                <n-grid-item v-for="token in sortedTokens" :key="token.id">
                  <div class="token-row">
                    <n-checkbox
                      :value="token.id"
                      class="token-checkbox"
                    >
                      <div class="token-item">
                        <span class="token-name" :title="token.name">
                          {{ token.name }}
                        </span>
                        <div class="token-meta">
                          <n-popselect
                            :value="
                              getTokenTemplateId(token.id) || DEFAULT_TEMPLATE_ID
                            "
                            :options="taskTemplateOptions"
                            :render-label="renderTemplateOption"
                            trigger="click"
                            @update:value="
                              (templateId) => applyTemplateToToken(token.id, templateId)
                            "
                          >
                            <n-tag
                              size="small"
                              :color="getTokenTemplateTagColor(token.id)"
                              class="template-tag"
                              @click.stop
                            >
                              模板：{{ getTokenTemplateName(token.id) }}
                            </n-tag>
                          </n-popselect>
                          <n-tag
                            size="small"
                            :type="getStatusType(token.id)"
                            class="status-tag"
                          >
                            {{ getStatusText(token.id) }}
                          </n-tag>
                          <!-- 显示token所属的分组 -->
                          <div
                            v-if="tokenStore.getTokenGroups(token.id).length > 0"
                            class="token-groups"
                          >
                            <n-tag
                              v-for="group in tokenStore.getTokenGroups(token.id)"
                              :key="group.id"
                              size="small"
                              :color="{ color: group.color, textColor: 'white' }"
                              class="group-tag"
                            >
                              {{ group.name }}
                            </n-tag>
                          </div>
                        </div>
                      </div>
                    </n-checkbox>
                    <n-button
                      size="tiny"
                      circle
                      class="token-settings-button"
                      @click.stop="openSettings(token)"
                      :title="`设置 ${token.name}`"
                    >
                      <template #icon>
                        <n-icon>
                          <Settings />
                        </n-icon>
                      </template>
                    </n-button>
                  </div>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </n-space>
        </n-card>

        <n-card title="自由组合模板" class="flexible-template-runner">
          <div class="flexible-template-runner__content">
            <n-select
              v-model:value="selectedFlexibleTemplateId"
              :options="flexibleTemplateOptions"
              placeholder="选择自由模板"
              :disabled="isRunning"
              class="flexible-template-select"
            />
            <n-button
              type="primary"
              :disabled="
                isRunning ||
                selectedTokens.length === 0 ||
                !selectedFlexibleTemplate
              "
              @click="executeSelectedFlexibleTemplate"
            >
              {{ isRunning ? "执行中..." : "执行所选模板" }}
            </n-button>
            <n-button :disabled="isRunning" @click="openFlexibleTemplateManager">
              管理模板
            </n-button>
          </div>
          <div class="flexible-template-runner__meta">
            <span v-if="selectedFlexibleTemplate">
              已选 {{ getFlexibleTemplateTaskCount(selectedFlexibleTemplate) }}
              项任务，将用于 {{ selectedTokens.length }} 个账号
            </span>
            <span v-else>尚未创建自由模板</span>
          </div>
        </n-card>

        <!-- Batch Functions -->
        <n-card title="批量功能列表" style="margin-top: 16px">
          <n-tabs type="line" animated>
            <n-tab-pane name="daily" tab="日常">
              <n-space vertical :size="8">
                <n-space>
                <n-button
                  size="small"
                  @click="claimHangUpRewards"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取挂机
                </n-button>
                <n-button
                  size="small"
                  @click="batchAddHangUpTime"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键加钟
                </n-button>
                <n-button
                  size="small"
                  @click="resetBottles"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  重置罐子
                </n-button>
                <n-button
                  size="small"
                  @click="batchlingguanzi"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取罐子
                </n-button>
                <n-button
                  size="small"
                  @click="batchclubsign"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键俱乐部签到
                </n-button>
                <n-popselect
                  :value="xianMasterDetectionMode"
                  :options="xianMasterDetectionOptions"
                  trigger="click"
                  @update:value="onXianMasterDetectionModeChange"
                >
                  <n-button
                    size="small"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    咸主检测
                  </n-button>
                </n-popselect>
                <n-button
                  size="small"
                  @click="batchStudy"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键答题
                </n-button>
                <n-button
                  size="small"
                  @click="batcharenafight"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isarenaActivityOpen
                  "
                >
                  一键竞技场战斗3次
                </n-button>
                <n-button
                  size="small"
                  @click="store_purchase"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  智能黑市购物
                </n-button>
                <n-button
                  size="small"
                  @click="collection_claimfreereward"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取珍宝阁
                </n-button>
                <n-button
                  size="small"
                  @click="batchGenieSweep"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键灯神扫荡
                </n-button>
                <n-popselect
                  :value="campChallengeMode"
                  :options="campChallengeModeOptions"
                  trigger="click"
                  @update:value="onCampChallengeModeChange"
                >
                  <n-button
                    size="small"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    营地挑战({{ campChallengeModeLabel }})
                  </n-button>
                </n-popselect>
                </n-space>
                <n-divider style="margin: 4px 0" />
                <span class="xiaoyaojin-hint">
                  商店购物列表（「金鱼模式」预设：青铜宝箱 5 折 / 黄金宝箱 5 折 / 铂金宝箱 8 折 /
                  招募令 10 折原价 / 黄金鱼竿 8 折；可微调折扣后批量下发，金鱼等活动的商店通用）
                </span>
                <n-space align="center" :size="8">
                  <span class="xiaoyaojin-hint">刷新次数</span>
                  <n-input-number
                    v-model:value="goldenfishShopSettings.purchaseCnt"
                    size="small"
                    :min="1"
                    :max="999"
                    :precision="0"
                    :show-button="false"
                    style="width: 90px"
                    :disabled="isRunning"
                  />
                  <span class="xiaoyaojin-hint">
                    （即游戏内 purchaseCnt，随列表一起下发；抓包提交值 15）
                  </span>
                </n-space>
                <n-space vertical :size="4">
                  <div
                    v-for="item in goldenfishShopItems"
                    :key="item.itemId"
                    class="goldenfish-shop-row"
                  >
                    <n-checkbox
                      v-model:checked="item.enabled"
                      size="small"
                      :disabled="isRunning"
                    >
                      {{ item.name }}（{{ item.itemId }}）
                    </n-checkbox>
                    <n-input-number
                      v-model:value="item.discount"
                      size="small"
                      :min="1"
                      :max="10"
                      :precision="0"
                      :show-button="false"
                      style="width: 72px"
                      :disabled="isRunning || !item.enabled"
                    />
                    <span class="xiaoyaojin-hint">折（10 = 原价）</span>
                  </div>
                </n-space>
                <n-space :size="8">
                  <n-button
                    size="small"
                    type="primary"
                    @click="applyGoldenfishShopList"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    设置购物列表
                  </n-button>
                  <n-button
                    size="small"
                    @click="resetGoldenfishShopDefaults"
                    :disabled="isRunning"
                  >
                    恢复金鱼模式默认
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  流程：store_getpurchase 读当前列表（页面刷新次数未配置时沿用服务端现值）→
                  store_setpurchase 写入勾选项 + 刷新次数；响应回显一致才记成功，未勾选的商品不在自动购买列表。
                </span>
                <n-divider style="margin: 4px 0" />
                <span class="xiaoyaojin-hint">
                  批量兑换码：每行一个兑换码（兼容空格/逗号/分号分割，自动去空去重、大小写敏感），
                  对所有选中账号依次兑换同一批码；「已兑过」不算失败，限流自动停本账号。
                </span>
                <n-input
                  v-model:value="redeemCodesInput"
                  type="textarea"
                  size="small"
                  :rows="4"
                  placeholder="每行一个兑换码，例如：&#10;wuzhounian2026&#10;xyzw666"
                  :disabled="isRunning"
                />
                <n-space :size="8">
                  <n-button
                    size="small"
                    type="primary"
                    @click="onBatchRedeemCodes"
                    :disabled="
                      isRunning ||
                      selectedTokens.length === 0 ||
                      !redeemCodesInput.trim()
                    "
                  >
                    批量兑换码
                  </n-button>
                </n-space>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="dungeon" tab="副本">
              <n-space>
                <n-button
                  size="small"
                  @click="climbTower"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键爬塔
                </n-button>
                <n-button
                  size="small"
                  @click="batchmengjing"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键梦境
                </n-button>
                <n-button
                  size="small"
                  @click="skinChallenge"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键换皮闯关
                </n-button>
                <n-button
                  size="small"
                  @click="batchClaimPeachTasks"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取蟠桃园任务
                </n-button>
                <n-button
                  size="small"
                  @click="batchBuyDreamItems"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键购买梦境商品
                </n-button>              
                <n-popselect
                  :value="footballPick"
                  :options="footballPickOptions"
                  trigger="click"
                  @update:value="onFootballPickChange"
                >
                  <n-button
                    size="small"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    一键竞猜({{ footballPickLabel }})
                  </n-button>
                </n-popselect>
                <n-button
                  size="small"
                  :disabled="isRunning || selectedTokens.length === 0"
                  @click="batchApexGuess(apexScheduleId)"
                >
                  逐鹿盐山竞猜
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="baoku" tab="宝库">
              <n-space>
                <n-button
                  size="small"
                  @click="batchbaoku13"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isbaokuActivityOpen
                  "
                >
                  一键宝库前3层
                </n-button>
                <n-button
                  size="small"
                  @click="batchbaoku45"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isbaokuActivityOpen
                  "
                >
                  一键宝库4,5层
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="weirdTower" tab="怪异塔">
              <n-space>
                <n-input-number
                  v-model:value="weirdTowerMaxClimb"
                  class="weird-tower-count-input"
                  size="small"
                  :min="1"
                  :precision="0"
                  :show-button="false"
                  placeholder="次数"
                  :disabled="isRunning"
                />
                <span class="weird-tower-count-unit">次</span>
                <n-button
                  size="small"
                  @click="climbWeirdTower"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键爬怪异塔
                </n-button>
                <n-button
                  size="small"
                  @click="batchUseItems"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键使用怪异塔道具
                </n-button>
                <n-button
                  size="small"
                  @click="batchMergeItems"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键怪异塔合成
                </n-button>
                <n-button
                  size="small"
                  type="primary"
                  @click="batchSmartItemHandling"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  智能道具处理
                </n-button>
                <n-button
                  size="small"
                  @click="batchClaimFreeEnergy"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWeirdTowerActivityOpen
                  "
                >
                  一键领取怪异塔免费道具
                </n-button>
                <n-button
                  size="small"
                  type="info"
                  ghost
                  @click="markSelectedAsShareReceivers"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  设为接受助力角色
                </n-button>
                <n-button
                  size="small"
                  type="info"
                  ghost
                  @click="markSelectedAsAssistPool"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  设置为助力角色池
                </n-button>
                <n-button
                  size="small"
                  @click="selectAssistPoolTokens"
                  :disabled="isRunning || assistPlan.assistPool.length === 0"
                >
                  选中当前助力角色池（{{ assistPlan.assistPool.length }}）
                </n-button>
                <n-button
                  size="small"
                  type="primary"
                  @click="showShareAssistModal = true"
                >
                  打开助力界面
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="resource" tab="资源">
              <n-space>
                <n-button
                  size="small"
                  @click="claimMondayWhiteJade"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取周一白玉
                </n-button>
                <n-button
                  size="small"
                  @click="appointPkRoomForGoldBrick"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  预约比赛拿金砖
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('box')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量开箱
                </n-button>
                <n-button
                  size="small"
                  @click="batchSmartOpenBox"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  智能开箱
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('pointsBox')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  按积分开箱
                </n-button>
                <n-button
                  size="small"
                  @click="batchClaimBoxPointReward"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取宝箱积分
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('fish')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量钓鱼
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('recruit')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量招募
                </n-button>
                <n-button
                  size="small"
                  @click="batchHeroUpgrade"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键英雄升星
                </n-button>
                <n-button
                  size="small"
                  @click="batchBookUpgrade"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键图鉴升星
                </n-button>
                <n-button
                  size="small"
                  @click="batchClaimStarRewards"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取图鉴奖励
                </n-button>
                <n-button
                  size="small"
                  @click="batchResourceUpgradeChain"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键升星领奖链
                </n-button>
                <n-button
                  size="small"
                  @click="batchClearItems"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键清空道具
                </n-button>
                <n-button
                  size="small"
                  @click="batchFishAutoMerge"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键合并鱼
                </n-button>
                <n-button
                  size="small"
                  @click="activityBuyRecruitWeekReward"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  招募周一次性奖励
                </n-button>
                <n-button
                  size="small"
                  @click="activityClaimBoxWeekFreeRewards"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  宝箱周免费奖励
                </n-button>
                <n-button
                  size="small"
                  @click="activityClaimBoxWeekMilestoneRewards"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  宝箱周达标奖励
                </n-button>
                <n-button
                  size="small"
                  @click="openBlackMarketModal"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    blackMarketLoading
                  "
                >
                  黑市周奖励
                </n-button>
                <n-button
                  size="small"
                  @click="legion_storebuygoods"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买四圣碎片
                </n-button>
                <n-button
                  size="small"
                  @click="legionStoreBuySkinCoins"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买俱乐部5皮肤币
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="legacy" tab="功法">
              <n-space>
                <n-button
                  size="small"
                  @click="batchLegacyStartHangUp"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量启动功法
                </n-button>
                <n-button
                  size="small"
                  @click="batchLegacyClaim"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量功法残卷领取
                </n-button>
                <n-button
                  size="small"
                  @click="showLegacyGiftModal = true"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量功法残卷赠送
                </n-button>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="monthly" tab="月度">
              <n-space>
                <n-button
                  size="small"
                  @click="batchTopUpFish"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键钓鱼补齐
                </n-button>
                <n-button
                  size="small"
                  @click="batchTopUpArena"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isarenaActivityOpen
                  "
                >
                  一键竞技场补齐
                </n-button>
                <!-- 2026-11-01 新增：智能补齐（按每日任务底线倒推今日目标）。
                     原「一键补齐」保持不动，两条口径并存，互不影响。 -->
                <n-button
                  size="small"
                  type="primary"
                  @click="batchSmartTopUpFish"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  智能钓鱼补齐
                </n-button>
                <n-button
                  size="small"
                  type="primary"
                  @click="batchSmartTopUpArena"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isarenaActivityOpen
                  "
                >
                  智能竞技场补齐
                </n-button>
                <n-button
                  size="small"
                  @click="openWarGuessModal"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !isWarGuessActivityOpen
                  "
                  :title="isWarGuessActivityOpen ? '' : warGuessActivityTip"
                >
                  月赛助威
                </n-button>
              </n-space>
              <span class="xiaoyaojin-hint">
                智能补齐 = 按<b>每日任务底线</b>倒推今天该到哪：钓鱼每日 3 次、竞技场每日 6
                分（3 场全胜）。例：11 月 10 日还剩 20 天 ⇒ 钓鱼补到
                <b>320 − 20×3 = 260</b>、竞技场补到 <b>240 − 20×6 = 120</b>，
                剩下的交给每日任务自然完成；只在当前进度低于该底线时才补。
                原「一键补齐」仍按日历平均摊平，口径不变。
              </span>
            </n-tab-pane>
            <n-tab-pane name="temporary" tab="临时活动">
              <!-- 当期活动：有凤来仪（2026-11-13 抓包接入，actId 前缀 261113x） -->
              <n-space vertical :size="8">
                <n-space align="center" :size="8" wrap>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchYoufengAll"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    有凤来仪·一键全套
                  </n-button>
                  <n-button
                    size="small"
                    type="warning"
                    @click="batchYoufengFinish"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    有凤来仪·收尾
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  有凤来仪（2026-11-13 抓包实证）：对<b>所有选中账号</b>一键跑完
                  <b>每日签到 + 免费礼包 → 战令任务 → 战令等级奖励 → 累计抽奖奖励 → 抽奖抽干</b>，
                  并按「抽奖推进战令任务 → 解锁等级奖励 → 又产券 → 再抽」<b>多轮循环到零进展</b>。
                  签到得券 5295×10、礼包得券×1；战令任务（每日 01~05 / 周 41~59，只领已达标且未领的）
                  给积分 5294；等级奖励与累计抽奖奖会再产券；抽奖 <b>十连优先、尾数逐张单抽</b>，
                  券余额以服务端响应快照为准。已领 / 未达成 / 活动未开按正常跳过，
                  触发限流(400340)自动停该账号，下次再跑即可。
                </span>
                <span class="xiaoyaojin-hint">
                  累计抽奖奖励以抓包实证的 <b>第 68 档</b> 为中心双向宽扫，
                  <b>连续 3 档不可领即停</b>；已领档位不再重发，抽奖次数涨上来后下轮还会再试。
                </span>
                <span class="xiaoyaojin-hint">
                  <b>「有凤来仪·收尾」</b>（2026-11-19 抓包实证，与上面一键全套<b>独立并存</b>）：
                  按实证顺序跑<b>累计奖 72~82 → 抽奖抽干 → 战令任务 51 + 等级奖 → 兑换A(5296→1023) → 抽奖 → 兑换B(5297→15001)</b>。
                  兑换份数按材料余额自动算、无材料跳过；已领档位不重发。
                  <b>打关卡（fight_startlevel/endlevel）不在本按钮内，需手动</b>——
                  它依赖客户端本地生成的 outputCode，无法可靠复现，提交失败会卡进度。
                </span>
              </n-space>
              <!-- 上一期临时活动（赛季淘汰赛助威 / 周年庆系列）已过期，2026-11-13 起整块屏蔽：
                   v-if="false" 保留接线源码便于下期轮换恢复，页面不再渲染任何旧按钮。
                   自由模板 flexibleTemplate.js 的「临时活动」分组里 7 个旧任务项已同步摘除。 -->
              <n-space v-if="false" vertical :size="8">
                <n-space align="center" :size="8" wrap>
                  <n-button
                    size="small"
                    @click="openSeasonOutCheerModal"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    赛季淘汰赛助威
                  </n-button>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnDailyClaim"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    领取周年庆每日奖励（战令·5档）
                  </n-button>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnWeekReward"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    领取周年庆每周奖励
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  周年庆每日奖励：对<b>所有选中账号</b>依次领取 5 个每日奖励
                 （activity_warordertaskclaim，actId 2610169，序号 01~05，每个得道具 5290
                  ×1）。已领取 / 任务未达成 / 活动未开的账号服务端会拒绝，按正常跳过处理；
                  触发限流(400340)会自动停该账号剩余领取，下次再跑即可。
                </span>
                <n-space align="center" :size="8" wrap>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnOneTimeReward"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    领取周年庆一次性奖励
                  </n-button>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnCelebrateClaim"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    领取周年庆助力奖励（签到+全服档+集卡）
                  </n-button>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnBossFight"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    周年庆攻打BOSS
                  </n-button>
                  <n-button
                    size="small"
                    type="primary"
                    @click="batchAnnLotteryDraw"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    周年庆抽奖（抽券+碎片换鱼珠）
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  周年庆一次性奖励：对<b>所有选中账号</b>领取两条一次性奖励——
                  ①总额奖（common_claimtotalreward，actId 2610167 / configId 261016701，
                  实测得道具 5292 + 37011 各 ×1）；
                  ②一次性礼包（activity_commonbuygoods，goodsId 26101661，**免费领取**，
                  实测得道具 40009 ×1）。已领取 / 未达成 / 活动未开按正常跳过处理。
                </span>
                <span class="xiaoyaojin-hint">
                  周年庆助力奖励（<b>与上面的「战令·5档」是两套独立系统，两个都要点</b>）：
                  <b>签到 → 个人每日档 → 全服助力档（掉卡就读卡）</b>
                  （celebrate_sign / celebrate_claimpersonal / celebrate_claimfullserver /
                  linkcard_readcard）。
                  <b>档位不再写死，全部按账号实际状态领</b>：个人档 = 签到天数；
                  全服档跳过已领的、升序试领，<b>碰到第一个未达成即停</b>；
                  掉落的集卡（实测 90112~90117）自动读掉。
                  日志出现「<b>扫档到此为止</b>」= 该账号已领干净，属正常收尾。
                </span>
                <span class="xiaoyaojin-hint">
                  周年庆抽奖：对<b>所有选中账号</b>把抽奖券抽干——
                  <b>十连抽，券剩个位数后自动转单抽</b>（activity_maydaylottery
                  {times:10 / 1}，券 = 道具 40009，余量从响应读，不前置探测）。
                  抽到的碎片（道具 5292）<b>满 10 个才换鱼珠</b>
                  （activity_exchange，activityId 2610165 / goodsId 261016526，得 1034 ×1），
                  <b>不足 10 个的零头一律不碰</b>——掉落随机，凑不满很正常，留给手动处理。
                  <b>「特别奖」（消耗积分的二选一）本按钮不碰</b>，请到游戏里手点。
                </span>
                <span class="xiaoyaojin-hint">
                  周年庆攻打BOSS：界面与「换皮闯关」相同但 actId 不同（换皮闯关按周五推算 =
                  2610161，本活动 = 2610163，所以换皮闯关入口打不了本活动）。
                  先拉取 towers_getinfo，对<b>今日开放且未通关</b>的 BOSS 逐个攻打
                  （周五 BOSS1 / 周六 BOSS2 / 周日 BOSS3 / 周一 BOSS4 / 周二 BOSS5 /
                  周三 BOSS6 / 周四全开），<b>每个 BOSS 最多 10 战</b>（8 关 + 失败冗余），
                  通关（pass）即停；今日已通关或未开放的服务端会拒绝，按正常跳过处理。
                </span>
                <span class="xiaoyaojin-hint">
                  周年庆每周奖励（<b>一周一次</b>，2026-10-29 接入，抓包实证
                  local-data/anniversary/xyzw_1029.pcap）：两步一气呵成——
                  ①领取战令周任务奖励（actId 2610169 序号 06~14，activity_warorderget 查询 +
                  activity_warordertaskclaim 领取，门槛表：06/07 达标 1、08 达标 2、
                  09/10/11 达标 8（11 = 营地挑战达标）、12/13/14 达标 3，
                  每个得道具 5290 ×10）；②「放入胶卷」用光 5290（activity_photo →
                  activity_claimphotoreward 指针循环，每块得 5293/钻石/集卡）。
                  余额不足一块时按差值投入最后一块（10-29 抓包实证 num:9 服务端照收），
                  下周补满自动领；拼图掉的新集卡（9014 系）自动读掉。
                  未达标 / 已领取 / 活动未开的服务端拒绝按正常跳过处理。
                </span>
                <span class="xiaoyaojin-hint">
                  盐场赛季淘汰赛（64 强）助威：助威名单按淘汰赛胜场取前 64 家俱乐部，
                  每家俱乐部点「助威」即对<b>所有选中账号</b>投票。
                  每账号每届仅可助威一家（记录键 sr:out:cheer:&lt;赛季首轮日期&gt;），
                  已助威或窗口未开时服务端会拒绝并在日志里给出原因；活跃度以服务端为准。
                </span>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="goldenfish" tab="金鱼">
              <n-space vertical :size="8">
                <!-- 检测金鱼号：达标账号自动进固定分组「金鱼组」 -->
                <n-space align="center" :size="8" wrap>
                  <n-button
                    size="small"
                    type="primary"
                    @click="runDetectGoldenfishAccounts"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    检测金鱼号
                  </n-button>
                  <n-input
                    v-model:value="goldenfishExcludeServers"
                    size="small"
                    class="goldenfish-exclude-input"
                    placeholder="例外 server id，逗号分隔"
                    :disabled="isRunning"
                  />
                </n-space>
                <span class="xiaoyaojin-hint">
                  达标条件（全部满足才入组）：招募令 ≥ 3,000；金砖 + 黄金鱼竿×600
                  ≥ 640,000；有效宝箱积分 ≥ 30,000（= 未兑换积分×0.52 + 木箱×1 +
                  青铜×10 + 黄金×20 + 铂金×50，钻石箱不计分）。达标账号合并进固定分组「{{
                    GOLDENFISH_GROUP_NAME
                  }}」：只加不删，老成员本次不达标也保留；想全量重建，在上方「管理分组」里删掉本组再重新检测。
                  「分组选择」点选「{{ GOLDENFISH_GROUP_NAME }}」即可整组跑金鱼任务；例外
                  server id 里的区服不检测、不入组。
                </span>
                <div
                  v-if="goldenfishDetectSummary"
                  class="goldenfish-detect-summary"
                >
                  <span>
                    上次检测：达标
                    <b>{{ goldenfishDetectSummary.qualified }}</b> 个 / 不达标
                    {{ goldenfishDetectSummary.unqualified }} 个 / 例外跳过
                    {{ goldenfishDetectSummary.excluded }} 个 / 失败
                    {{ goldenfishDetectSummary.failed }} 个；「{{
                      GOLDENFISH_GROUP_NAME
                    }}」现有 {{ goldenfishDetectSummary.groupSize }} 个
                  </span>
                  <div
                    v-if="goldenfishDetectSummary.qualifiedNames.length > 0"
                    class="goldenfish-detect-names"
                  >
                    <n-tag
                      v-for="name in goldenfishDetectSummary.qualifiedNames"
                      :key="name"
                      size="small"
                      type="success"
                    >
                      {{ name }}
                    </n-tag>
                  </div>
                </div>
                <n-space align="center" :size="8">
                  <n-input-number
                    v-model:value="goldenfishCount"
                    class="xiaoyaojin-draws-input"
                    size="small"
                    :min="1"
                    :max="3000"
                    :precision="0"
                    :show-button="false"
                    placeholder="投掷数量"
                    :disabled="isRunning"
                  />
                  <span class="xiaoyaojin-hint"
                    >投掷数量（≤3000；投前先查 5286 存量，不足按存量投，没有则跳过）</span
                  >
                </n-space>
                <n-space :size="8">
                  <n-button
                    size="small"
                    type="primary"
                    @click="goldenfishUseItem(goldenfishCount)"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    投道具
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  金鱼为秋季限时活动：autumn_useitem {'{'}itemNum: N{'}'}，单发按数量投掷，
                  服务端自动扣减并返回奖励与前进距离；活动未开视为正常跳过。
                  投掷前先读 5286 存量：请求数超过存量按存量投，存量为 0 直接跳过（库存快照读不到时按请求数投，以服务端为准）。
                  完整自动金鱼开发中——协议见 docs/goldenfish-autumn-protocol.md。
                  商店购物列表已移至「日常」栏目（金鱼活动的商店也用它）。
                </span>

                <!-- 金鱼消耗（第一步 2026-09-26）：招募 → 宝箱积分 → 钓鱼（黄金竿） -->
                <n-divider style="margin: 6px 0 2px" />
                <n-space align="center" :size="8" wrap>
                  <span class="xiaoyaojin-hint" style="white-space: nowrap"
                    >招募目标</span
                  >
                  <n-input-number
                    v-model:value="goldenfishConsumeSettings.recruitTarget"
                    class="xiaoyaojin-draws-input"
                    size="small"
                    :min="0"
                    :max="999999"
                    :precision="0"
                    :show-button="false"
                    :disabled="isRunning"
                  />
                  <span class="xiaoyaojin-hint" style="white-space: nowrap"
                    >宝箱积分目标</span
                  >
                  <n-input-number
                    v-model:value="goldenfishConsumeSettings.boxTarget"
                    class="xiaoyaojin-draws-input"
                    size="small"
                    :min="0"
                    :max="9999999"
                    :precision="0"
                    :show-button="false"
                    :disabled="isRunning"
                  />
                  <span class="xiaoyaojin-hint" style="white-space: nowrap"
                    >钓鱼目标</span
                  >
                  <n-input-number
                    v-model:value="goldenfishConsumeSettings.fishTarget"
                    class="xiaoyaojin-draws-input"
                    size="small"
                    :min="0"
                    :max="999999"
                    :precision="0"
                    :show-button="false"
                    :disabled="isRunning"
                  />
                </n-space>
                <n-space :size="8" wrap>
                  <n-button
                    size="small"
                    type="primary"
                    @click="runGoldenfishConsumeAll"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    一键跑第一阶段全流程
                  </n-button>
                  <n-button
                    size="small"
                    @click="runGoldenfishRecruit"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    只跑招募
                  </n-button>
                  <n-button
                    size="small"
                    @click="runGoldenfishBoxes"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    只跑宝箱
                  </n-button>
                  <n-button
                    size="small"
                    @click="runGoldenfishFish"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    只跑钓鱼
                  </n-button>
                  <n-button
                    size="small"
                    @click="runGoldenfishClaimProgressRewards"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    领取进度奖励
                  </n-button>
                  <n-button
                    size="small"
                    type="warning"
                    @click="runGoldenfishFinish"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    一键收尾（第1~16步）
                  </n-button>
                </n-space>
                <span class="xiaoyaojin-hint">
                  金鱼第一阶段全流程（每账号先查活动进度再补差值，可分多天断点续跑）：
                  <b>① 招募/宝箱/钓鱼 三路并行</b>（做到预设值或用光存货；独立限流、协议层并发安全；
                  曾因「数量已发生变化」保守独占，后定案真凶是整批开箱规则并已修复，2026-09-30 恢复三路并行）
                  → <b>② 把金鱼普通道具(5287)全部开掉</b>（产出硬通货 5288；特殊道具绝不动）
                  → <b>③ 清空普通道具</b>（按定义 = <b>非金鱼道具</b>；52xx 金鱼段不在本步，
                  5288/5286 在保护名单，绝不触碰）
                  → <b>④⑤⑥ 英雄升星 → 图鉴升星 → 领图鉴奖励</b>（因果链，一次连接按序做完）
                  → <b>⑦ 领取邮件</b>（宝箱周返还，累积 ≥ 32000 才收）。
                  🔴 <b>进度奖励（activity_claimtaskreward）不在编排内</b>：实测 authuser 会话发领奖
                  服务端不响应（挂死且不生效）。独立按钮「领取进度奖励」= 会话缺口实验入口
                  （实验 F：连接 p= 去 roleId 对齐游戏 SDK 四字段，2026-10-01 部署）——
                  <b>跑一个号即有结论：仍挂死 = 假设排除；有响应（哪怕"已领过"错误码）= 通道打通</b>
                  （差异分析：docs/goldenfish-claim-session-gap-analysis.md）。领完产生的新 5287 由下一次
                  编排的开包步骤消化。
                  <b>同一角色同一时间只允许一个运行写背包</b>：
                  同页面重复启动会被拒，跨标签页/窗口用 localStorage 租约让后者跳过
                  （跳过日志会打出<b>持有者 tab 与最后续租时间</b>——若是自己上次刷新/关页留下的僵尸租约，
                  最长 5 分钟自动过期；页面正常关闭/刷新会主动归还）。
                  2026-09-29 定案：<b>服务端只接受整批开箱（单帧恰好 10 个），余数批会被拒</b>
                  「宝箱数量已发生变化，请重新操作」——所以开箱一律按整批对齐，
                  余数不足一批的（如木箱扣掉保留 200 后只剩几个）<b>直接不开</b>，日志会提示「开不动」。
                  招募 hero_recruit 消耗招募令 1001；宝箱
                  item_openbox + 积分兑换（<b>积分 ≥ 1000 走一键 item_batchclaimboxpointreward
                  一帧兑光；不足 1000 不兑换、攒着</b>，金鱼期间优先效率、不做逐档抠零头）
                  迭代推进到目标，钻石宝箱一律不开、木箱保留 200
                  个，退出后差值精确开箱（同样整批）、剩余积分不兑换留活动结束；钓鱼
                  artifact_lottery 只用黄金鱼竿 1012，<b>有多少做多少</b>，缺口记日志留待收尾阶段金砖买竿补全。
                  <b>三路并行下的扣减校验口径</b>：钓鱼会概率性掉落宝箱（各档积分面值）/鱼竿（11.11%）/
                  招募令（11.11%），都是<b>正向获取</b>，库存可能不降反升 —— 三处逐帧校验统一为
                  <b>净耗 &gt; 消耗数（多扣）才算异常</b>，正向带进只记日志不中止。
                  <b>编排最后会领邮件</b>（mail_claimallattachment，与每日任务的领取邮件同命令）：
                  开箱多的号会有<b>宝箱周返还宝箱</b>走邮件 —— 宝箱周<b>每消耗 8000 积分 1 轮、
                  最多 4 轮</b>，所以<b>累积 ≥ 32000 才领取（别收早了）</b>，未满只记日志；
                  无箱可开时还会<b>一键领取 + 开普通道具(5287)救援</b>——积分 ≥ 1000 先兑换、
                  普通道具开出期望 0.205 铂金箱/个回流，领取开包后仍无可开积分才暂停等补货。
                  若日志出现 <b>🚨 确有另一个客户端在开同一个角色</b>，就是同一账号被两个运行/设备
                  同时开箱（先停掉其它窗口再跑）。
                  触发限流(400340)会弹框：更换 IP
                  后点「立即重试」立刻重试，也会每 5 秒自动重试、成功即自动关窗。
                </span>
              </n-space>
            </n-tab-pane>
            <n-tab-pane name="autoRefine" tab="自动洗练">
              <n-space vertical>
                <n-space align="center" :size="10">
                  <span>武将</span>
                  <n-select
                    v-model:value="autoRefineHeroId"
                    :options="autoRefineHeroOptions"
                    filterable
                    clearable
                    size="small"
                    placeholder="选择武将（可搜索）"
                    style="width: 190px"
                    :disabled="isRunning"
                  />
                  <span>目标属性</span>
                  <n-select
                    v-model:value="autoRefineAttrId"
                    :options="attrOptions"
                    size="small"
                    placeholder="选择属性"
                    style="width: 130px"
                    :disabled="isRunning"
                  />
                  <span>≥</span>
                  <n-input-number
                    v-model:value="autoRefineAttrValue"
                    size="small"
                    :min="0.1"
                    :precision="1"
                    :show-button="false"
                    placeholder="百分比"
                    style="width: 96px"
                    :disabled="isRunning"
                  />
                  <span>%</span>
                  <span>帧间隔</span>
                  <n-input-number
                    v-model:value="autoRefineFrameDelay"
                    size="small"
                    :min="0"
                    :max="10000"
                    :precision="0"
                    :show-button="false"
                    style="width: 92px"
                    :disabled="isRunning"
                  />
                  <span>ms</span>
                  <n-button
                    size="small"
                    type="primary"
                    @click="autoRefine"
                    :disabled="isRunning || selectedTokens.length === 0"
                  >
                    开始自动洗练
                  </n-button>
                </n-space>
                <n-text depth="3" style="font-size: 12px; line-height: 1.7">
                  勾选角色后按勾选顺序逐个执行（不并发）。白玉超过 40 万才启动，
                  单角色最多 4000 次淬炼（约 40 万白玉），四件装备共享该预算、命中即停；
                  命中条件为出现所选属性且数值 ≥ 设定百分比。装备存在锁定孔位则整件跳过
                  （不解锁、不消耗彩玉），武将不存在或白玉不足则跳过该角色；
                  缺少装备孔位或武器等级不足 4000 也会跳过该件。执行中可用页面「停止」按钮中断。
                </n-text>
              </n-space>
            </n-tab-pane>
          </n-tabs>
        </n-card>
      </div>

      <!-- Right Column - Execution Log -->
      <div class="right-column">
        <n-card class="log-card">
          <template #header>
            <div class="custom-card-header">
              <div class="log-card-title-row">
                <div class="card-title">
                  {{
                    currentRunningTokenName
                      ? `正在执行: ${currentRunningTokenName}`
                      : "执行日志"
                  }}
                  <span class="log-count">
                    {{ logs.length }}/{{ batchSettings.maxLogEntries || 1000 }}
                  </span>
                </div>
                <n-tag
                  v-if="errorCount > 0"
                  type="error"
                  size="small"
                  class="log-error-tag"
                >
                  {{ errorCount }} 个错误
                </n-tag>
              </div>
              <div class="log-header-controls">
                <div class="log-control-group">
                  <n-checkbox v-model:checked="autoScrollLog" size="small">
                    自动滚动
                  </n-checkbox>
                  <n-checkbox v-model:checked="filterErrorsOnly" size="small">
                    只看错误
                  </n-checkbox>
                  <n-checkbox
                    v-model:checked="tokenStore.connectionDiagnosticsEnabled"
                    size="small"
                    :disabled="isRunning"
                  >
                    连接诊断
                  </n-checkbox>
                </div>
                <div class="log-control-group log-control-group--actions">
                  <n-button
                    size="small"
                    :disabled="!tokenStore.connectionDiagnosticsEnabled"
                    @click="exportConnectionDiagnostics"
                  >
                    导出诊断
                  </n-button>
                  <n-button size="small" @click="clearLogs"> 清空日志 </n-button>
                  <n-button size="small" @click="copyLogs"> 复制日志 </n-button>
                </div>
              </div>
            </div>
          </template>
          <n-progress
            type="line"
            :percentage="currentProgress"
            :indicator-placement="'inside'"
            processing
          />
          <div class="log-container" ref="logContainer">
            <div
              v-for="log in filteredLogs"
              :key="log.id"
              class="log-item"
              :class="log.type"
            >
              <span class="time">{{ log.time }}</span>
              <span class="message">{{ log.message }}</span>
            </div>
          </div>
        </n-card>
      </div>
    </div>

    <!-- Settings Modal -->
    <n-modal
      v-model:show="showSettingsModal"
      preset="card"
      :title="`任务设置 - ${currentSettingsTokenName}`"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="currentSettings.towerFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="currentSettings.bossFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS次数</label>
            <n-select
              v-model:value="currentSettings.bossTimes"
              :options="bossTimesOptions"
              size="small"
            />
          </div>
          <div class="setting-item" style="grid-column: 1 / -1">
            <label class="setting-label">换皮闯关目标（不选则跳过）</label>
            <n-checkbox-group v-model:value="currentSettings.skinChallengeTargets">
              <n-space :size="12" :wrap="true">
                <n-checkbox
                  v-for="option in skinChallengeTargetOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </n-checkbox>
              </n-space>
            </n-checkbox-group>
          </div>
          <div class="setting-switches">
            <div class="switch-row">
              <span class="switch-label">领罐子</span
              ><n-switch v-model:value="currentSettings.claimBottle" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领挂机</span
              ><n-switch v-model:value="currentSettings.claimHangUp" />
            </div>
            <div class="switch-row">
              <span class="switch-label">竞技场</span
              ><n-switch v-model:value="currentSettings.arenaEnable" />
            </div>
            <div class="switch-row">
              <span class="switch-label">智能开箱</span
              ><n-switch v-model:value="currentSettings.openBox" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领取邮件奖励</span
              ><n-switch v-model:value="currentSettings.claimEmail" />
            </div>
            <div class="switch-row">
              <span class="switch-label">黑市购买物品</span
              ><n-switch v-model:value="currentSettings.blackMarketPurchase" />
            </div>
            <div class="switch-row">
              <span class="switch-label">付费招募</span
              ><n-switch v-model:value="currentSettings.payRecruit" />
            </div>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; display: flex; justify-content: space-between">
          <n-button type="warning" :on-click="clearSettings">清除设置</n-button>
          <n-button type="primary" @click="saveSettings">保存设置</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Batch Token Settings Modal：字段与单角色齿轮弹窗一致，对选中账号批量应用/清除 -->
    <n-modal
      v-model:show="showBatchTokenSettingsModal"
      preset="card"
      :title="`批量角色设置 - 已选 ${batchTokenSettingsCount} 个账号`"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <n-alert
          type="info"
          :bordered="false"
          size="small"
          style="margin-bottom: 12px"
        >
          应用时会<b>整份覆盖</b>每个选中账号的独立设置（与齿轮「保存设置」一致）；
          打开时已预填选中账号的<b>共同值</b>（有分歧的字段显示默认值）。只影响单角色独立设置，不影响模板。
        </n-alert>
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="batchTokenSettings.towerFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="batchTokenSettings.bossFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS次数</label>
            <n-select
              v-model:value="batchTokenSettings.bossTimes"
              :options="bossTimesOptions"
              size="small"
            />
          </div>
          <div class="setting-item" style="grid-column: 1 / -1">
            <label class="setting-label">换皮闯关目标（不选则跳过）</label>
            <n-checkbox-group v-model:value="batchTokenSettings.skinChallengeTargets">
              <n-space :size="12" :wrap="true">
                <n-checkbox
                  v-for="option in skinChallengeTargetOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </n-checkbox>
              </n-space>
            </n-checkbox-group>
          </div>
          <div class="setting-switches">
            <div class="switch-row">
              <span class="switch-label">领罐子</span
              ><n-switch v-model:value="batchTokenSettings.claimBottle" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领挂机</span
              ><n-switch v-model:value="batchTokenSettings.claimHangUp" />
            </div>
            <div class="switch-row">
              <span class="switch-label">竞技场</span
              ><n-switch v-model:value="batchTokenSettings.arenaEnable" />
            </div>
            <div class="switch-row">
              <span class="switch-label">智能开箱</span
              ><n-switch v-model:value="batchTokenSettings.openBox" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领取邮件奖励</span
              ><n-switch v-model:value="batchTokenSettings.claimEmail" />
            </div>
            <div class="switch-row">
              <span class="switch-label">黑市购买物品</span
              ><n-switch v-model:value="batchTokenSettings.blackMarketPurchase" />
            </div>
            <div class="switch-row">
              <span class="switch-label">付费招募</span
              ><n-switch v-model:value="batchTokenSettings.payRecruit" />
            </div>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; display: flex; justify-content: space-between">
          <n-button type="warning" :on-click="clearBatchTokenSettings">清除全部设置</n-button>
          <n-button type="primary" @click="applyBatchTokenSettings">
            应用到 {{ batchTokenSettingsCount }} 个账号
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Batch Result Modal -->
    <n-modal
      v-model:show="showBatchResultModal"
      preset="card"
      title="批量任务完成情况"
      style="width: 90%; max-width: 360px"
    >
      <div class="batch-result-content">
        <div class="batch-result-count">
          <strong>{{ batchResult.completedCount }}</strong>
          <span>/</span>
          <strong>{{ batchResult.totalCount }}</strong>
        </div>
        <div class="batch-result-label">完成数量 / 总数量</div>
        <div v-if="failedBatchTokens.length > 0" class="batch-failed-tokens">
          <div class="batch-failed-title">失败角色清单</div>
          <div
            v-for="token in failedBatchTokens"
            :key="token.id"
            class="batch-failed-token"
          >
            {{ token.name }}
          </div>
        </div>
        <div v-else class="batch-no-failures">全部角色执行成功</div>
      </div>
      <div class="modal-actions" style="margin-top: 20px; text-align: right">
        <n-button
          type="warning"
          :disabled="batchResult.failedTokenIds.length === 0"
          @click="selectFailedBatchTokens"
          style="margin-right: 8px"
        >
          选中错误账号
        </n-button>
        <n-button type="primary" @click="showBatchResultModal = false">
          关闭
        </n-button>
      </div>
    </n-modal>

    <!-- 金鱼收尾结果（第 15/16 步：判定 + 失败清单下载） -->
    <n-modal
      v-model:show="showGoldenfishFinishModal"
      preset="card"
      title="金鱼收尾结果"
      style="width: 90%; max-width: 520px"
    >
      <div v-if="goldenfishFinishSummary" class="batch-result-content">
        <div class="batch-result-label">
          成功 <strong style="color: #18a058">{{ goldenfishFinishSummary.successCount }}</strong>
          / 失败 <strong style="color: #d03050">{{ goldenfishFinishSummary.failedCount }}</strong>
          / 跳过 {{ goldenfishFinishSummary.skippedCount }}
          （共 {{ goldenfishFinishSummary.total }} 个账号）
        </div>
        <div class="batch-result-label" style="margin-top: 6px; color: #888">
          判定口径：金鱼特殊道具(5288) ≥ 250
        </div>
        <div v-if="goldenfishFinishSummary.failures.length > 0" class="batch-failed-tokens">
          <div class="batch-failed-title">失败角色清单（可下载后手动补做）</div>
          <div
            v-for="(row, i) in goldenfishFinishSummary.failures"
            :key="i"
            class="batch-failed-token"
          >
            {{ row.name }}（服{{ row.serverId }}）5288={{ row.specialCount }}，差 {{ row.shortfall }}；
            {{ row.reasonText }}
          </div>
        </div>
        <div v-else class="batch-no-failures">全部账号收尾成功 🎉</div>
      </div>
      <div class="modal-actions" style="margin-top: 20px; text-align: right">
        <n-button
          type="warning"
          :disabled="!goldenfishFinishSummary"
          @click="downloadGoldenfishFinishReport"
          style="margin-right: 8px"
        >
          下载失败清单
        </n-button>
        <n-button type="primary" @click="showGoldenfishFinishModal = false">
          关闭
        </n-button>
      </div>
    </n-modal>

    <!-- Xian Master Detection Result Modal -->
    <n-modal
      v-model:show="showXianMasterResultModal"
      preset="card"
      title="咸主检测结果"
      :mask-closable="false"
      :close-on-esc="false"
      style="width: 92%; max-width: 620px"
    >
      <div class="xian-master-result-content">
        <div class="xian-master-result-summary">
          <span>发现咸主 {{ xianMasterResult.detected }} 个</span>
          <span>忽略 {{ xianMasterResult.ignored }} 个</span>
          <span>无咸主 {{ xianMasterResult.withoutBoss }} 个</span>
          <span>失败 {{ xianMasterResult.failed }} 个</span>
        </div>
        <div
          v-if="xianMasterResult.detectedRoles.length > 0"
          class="xian-master-result-list"
        >
          <div class="xian-master-result-title">有咸主的角色</div>
          <div
            v-for="item in xianMasterResult.detectedRoles"
            :key="`${item.tokenId}-${item.bossId}`"
            class="xian-master-result-row"
          >
            <div class="xian-master-result-role">
              {{ item.roleName || item.tokenName }}
              <span>角色 ID：{{ item.roleId || "未知" }}</span>
            </div>
            <div class="xian-master-result-boss">
              咸主：{{ item.bossName || `角色 ID ${item.bossId}` }}
            </div>
          </div>
        </div>
        <n-empty v-else description="没有检测到需要展示的咸主角色" />
      </div>
      <div class="modal-actions" style="margin-top: 20px; text-align: right">
        <n-button @click="copyXianMasterResult" style="margin-right: 8px">
          <template #icon>
            <n-icon><Copy /></n-icon>
          </template>
          复制结果
        </n-button>
        <n-button type="primary" @click="showXianMasterResultModal = false">
          关闭
        </n-button>
      </div>
    </n-modal>

    <!-- Task Template Modal -->
    <n-modal
      v-model:show="showTaskTemplateModal"
      preset="card"
      :title="currentTemplateId ? '编辑任务模板' : '任务模板设置'"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">模板名称</label>
            <n-input
              v-model:value="currentTemplateName"
              placeholder="请输入模板名称"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="currentTemplate.towerFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="currentTemplate.bossFormation"
              :options="currentFormationOptions"
              size="small"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS次数</label>
            <n-select
              v-model:value="currentTemplate.bossTimes"
              :options="bossTimesOptions"
              size="small"
            />
          </div>
          <div class="setting-item" style="grid-column: 1 / -1">
            <label class="setting-label">换皮闯关目标（不选则跳过）</label>
            <n-checkbox-group v-model:value="currentTemplate.skinChallengeTargets">
              <n-space :size="12" :wrap="true">
                <n-checkbox
                  v-for="option in skinChallengeTargetOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </n-checkbox>
              </n-space>
            </n-checkbox-group>
          </div>
          <div class="setting-switches">
            <div class="switch-row">
              <span class="switch-label">领罐子</span
              ><n-switch v-model:value="currentTemplate.claimBottle" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领挂机</span
              ><n-switch v-model:value="currentTemplate.claimHangUp" />
            </div>
            <div class="switch-row">
              <span class="switch-label">竞技场</span
              ><n-switch v-model:value="currentTemplate.arenaEnable" />
            </div>
            <div class="switch-row">
              <span class="switch-label">智能开箱</span
              ><n-switch v-model:value="currentTemplate.openBox" />
            </div>
            <div class="switch-row">
              <span class="switch-label">领取邮件奖励</span
              ><n-switch v-model:value="currentTemplate.claimEmail" />
            </div>
            <div class="switch-row">
              <span class="switch-label">黑市购买物品</span
              ><n-switch v-model:value="currentTemplate.blackMarketPurchase" />
            </div>
            <div class="switch-row">
              <span class="switch-label">付费招募</span
              ><n-switch v-model:value="currentTemplate.payRecruit" />
            </div>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showTaskTemplateModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button @click="saveTaskTemplate" type="primary">保存模板</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Apply Template Modal -->
    <n-modal
      v-model:show="showApplyTemplateModal"
      preset="card"
      title="应用任务模板"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">选择模板</label>
            <n-select
              v-model:value="selectedTemplateId"
              :options="taskTemplateOptions"
              placeholder="请选择要应用的模板"
              size="small"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">选择账号</label>

            <!-- 分组快速选择 -->
            <div
              style="
                margin-bottom: 12px;
                border-bottom: 1px solid #eee;
                padding-bottom: 8px;
              "
            >
              <div style="font-size: 12px; color: #86909c; margin-bottom: 8px">
                快速选择分组：
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <n-button
                  v-for="group in tokenGroups"
                  :key="group.id"
                  size="small"
                  @click="
                    () => {
                      const groupTokenIds = getValidGroupTokenIds(group.id);
                      groupTokenIds.forEach((id) => {
                        if (!selectedTokensForApply.includes(id)) {
                          selectedTokensForApply.push(id);
                        }
                      });
                    }
                  "
                  :style="{
                    borderColor: group.color,
                    color: group.color,
                  }"
                  ghost
                >
                  {{ group.name }}
                </n-button>
                <div
                  v-if="tokenGroups.length === 0"
                  style="font-size: 12px; color: #ccc"
                >
                  暂无分组
                </div>
              </div>
            </div>

            <n-checkbox
              :checked="isAllSelectedForApply"
              :indeterminate="isIndeterminateForApply"
              @update:checked="handleSelectAllForApply"
            >
              全选
            </n-checkbox>
            <n-checkbox-group
              v-model:value="selectedTokensForApply"
              style="margin-top: 8px"
            >
              <n-grid :cols="2" :x-gap="12" :y-gap="8">
                <n-grid-item v-for="token in sortedTokens" :key="token.id">
                  <n-checkbox :value="token.id">{{ token.name }}</n-checkbox>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showApplyTemplateModal = false">取消</n-button>
          <n-button
            @click="applyTemplate"
            type="success"
            :disabled="
              !selectedTemplateId || selectedTokensForApply.length === 0
            "
            >应用模板</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- Template Manager Modal -->
    <n-modal
      v-model:show="showTemplateManagerModal"
      preset="card"
      title="任务模板管理"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div
          class="modal-header-actions"
          style="
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          "
        >
          <div>
            <n-button type="primary" @click="openNewTemplateModal"
              >新增模板</n-button
            >
            <n-button
              @click="openApplyTemplateModal"
              type="success"
              style="margin-left: 8px"
              >应用模板</n-button
            >
            <n-button
              @click="openAccountTemplateModal"
              type="info"
              style="margin-left: 8px"
              >查看账号模板引用</n-button
            >
          </div>
          <n-input placeholder="搜索模板" size="small" style="width: 200px" />
        </div>

        <!-- Template List -->
        <div
          class="template-list"
          style="max-height: 400px; overflow-y: auto; margin-bottom: 16px"
        >
          <n-card
            v-for="template in filteredTaskTemplates"
            :key="template.id"
            size="small"
            style="margin-bottom: 12px"
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
              "
            >
              <div>
                <h4 style="margin: 0; margin-bottom: 8px">
                  {{ template.name }}
                </h4>
                <div style="font-size: 12px; color: #86909c">
                  创建时间: {{ new Date(template.createdAt).toLocaleString() }}
                  <span v-if="template.updatedAt"
                    >, 更新时间:
                    {{ new Date(template.updatedAt).toLocaleString() }}</span
                  >
                </div>
              </div>
              <div style="display: flex; gap: 8px">
                <n-button size="small" @click="openEditTemplateModal(template)"
                  >编辑</n-button
                >
                <n-button
                  size="small"
                  type="error"
                  @click="deleteTaskTemplate(template.id)"
                  >删除</n-button
                >
              </div>
            </div>
          </n-card>
          <div
            v-if="filteredTaskTemplates.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无模板
          </div>
        </div>

        <!-- Actions -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showTemplateManagerModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Account Template References Modal -->
    <n-modal
      v-model:show="showAccountTemplateModal"
      preset="card"
      title="账号模板引用查看"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div
          class="modal-header-actions"
          style="
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          "
        >
          <div>
            <span>共 {{ filteredAccountTemplates.length }} 个账号</span>
          </div>
          <div style="display: flex; gap: 8px; align-items: center">
            <label style="font-size: 12px; color: #86909c">按模板筛选:</label>
            <n-select
              v-model:value="selectedTemplateForFilter"
              :options="taskTemplates"
              label-field="name"
              value-field="id"
              placeholder="全部模板"
              size="small"
              @update:value="filterAccountTemplates"
              style="width: 180px"
            />
          </div>
        </div>

        <!-- Account Template List -->
        <div
          class="account-template-list"
          style="max-height: 400px; overflow-y: auto; margin-bottom: 16px"
        >
          <n-card
            v-for="item in filteredAccountTemplates"
            :key="item.tokenId"
            size="small"
            style="margin-bottom: 12px"
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
              "
            >
              <div>
                <h4 style="margin: 0; margin-bottom: 4px">
                  {{ item.tokenName }}
                </h4>
              </div>
              <div>
                <n-tag
                  :color="getTemplateTagColor(item.templateColor)"
                  size="small"
                >
                  {{ item.templateName }}
                </n-tag>
              </div>
            </div>
          </n-card>
          <div
            v-if="filteredAccountTemplates.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无账号数据
          </div>
        </div>

        <!-- Actions -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showAccountTemplateModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Flexible Template Manager Modal -->
    <n-modal
      v-model:show="showFlexibleTemplateManagerModal"
      preset="card"
      title="自由模板管理"
      style="width: 92%; max-width: 860px"
    >
      <div class="flexible-manager-toolbar">
        <div>
          <div class="flexible-manager-title">完整任务自由组合</div>
        </div>
        <n-button type="primary" @click="openNewFlexibleTemplate">
          新增自由模板
        </n-button>
      </div>

      <div class="flexible-template-list">
        <div
          v-for="template in flexibleTemplates"
          :key="template.id"
          class="flexible-template-row"
        >
          <div class="flexible-template-row__main">
            <div class="flexible-template-row__name">{{ template.name }}</div>
            <div class="flexible-template-row__meta">
              {{ getFlexibleTemplateTaskCount(template) }} 项任务
              <span v-if="template.updatedAt">
                · 更新于 {{ new Date(template.updatedAt).toLocaleString() }}
              </span>
            </div>
          </div>
          <div class="flexible-template-row__actions">
            <n-button
              size="small"
              type="primary"
              :disabled="isRunning || selectedTokens.length === 0"
              @click="runFlexibleTemplate(template)"
            >
              执行
            </n-button>
            <n-button size="small" @click="openEditFlexibleTemplate(template)">
              编辑
            </n-button>
            <n-button
              size="small"
              type="error"
              secondary
              @click="deleteFlexibleTemplate(template.id)"
            >
              删除
            </n-button>
          </div>
        </div>
        <n-empty
          v-if="flexibleTemplates.length === 0"
          description="暂无自由模板"
          class="flexible-template-empty"
        />
      </div>

      <div class="modal-actions flexible-manager-footer">
        <n-button @click="showFlexibleTemplateManagerModal = false">
          关闭
        </n-button>
      </div>
    </n-modal>

    <!-- Flexible Template Editor Modal -->
    <n-modal
      v-model:show="showFlexibleTemplateEditorModal"
      preset="card"
      :title="editingFlexibleTemplateId ? '编辑自由模板' : '新增自由模板'"
      style="width: 94%; max-width: 980px"
    >
      <div class="flexible-template-editor">
        <div class="flexible-editor-name">
          <label class="setting-label">模板名称</label>
          <n-input
            v-model:value="flexibleTemplateName"
            placeholder="请输入模板名称"
            maxlength="40"
            show-count
          />
        </div>

        <div class="flexible-editor-heading">
          <div>
            <div class="flexible-editor-heading__title">选择任务</div>
            <div class="flexible-editor-heading__meta">
              已选择 {{ flexibleTemplateTasks.length }} 项
            </div>
          </div>
          <n-space size="small">
            <n-button size="small" @click="selectAllFlexibleTasks">
              全选
            </n-button>
            <n-button size="small" @click="clearFlexibleTasks">
              清空
            </n-button>
          </n-space>
        </div>

        <n-checkbox-group v-model:value="flexibleTemplateTasks">
          <section
            v-for="group in flexibleTaskGroups"
            :key="group.name"
            class="flexible-task-group"
          >
            <div class="flexible-task-group__header">
              <span>{{ group.label }}</span>
              <span>{{ group.tasks.length }} 项</span>
            </div>
            <div class="flexible-task-grid">
              <n-checkbox
                v-for="task in group.tasks"
                :key="task.value"
                :value="task.value"
                class="flexible-task-option"
              >
                <span>{{ task.label }}</span>
                <n-tag v-if="task.requires" size="tiny" type="warning">
                  需参数
                </n-tag>
              </n-checkbox>
            </div>
          </section>
        </n-checkbox-group>

        <n-divider title-placement="left">模板参数</n-divider>
        <div class="flexible-settings-grid">
          <div class="setting-item">
            <label class="setting-label">爬塔阵容</label>
            <n-select
              v-model:value="flexibleTemplateSettings.towerFormation"
              :options="currentFormationOptions"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">BOSS阵容</label>
            <n-select
              v-model:value="flexibleTemplateSettings.bossFormation"
              :options="currentFormationOptions"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">军团BOSS次数</label>
            <n-select
              v-model:value="flexibleTemplateSettings.bossTimes"
              :options="bossTimesOptions"
            />
          </div>
          <div class="setting-item" style="grid-column: 1 / -1">
            <label class="setting-label">换皮闯关目标（不选则跳过）</label>
            <n-checkbox-group
              v-model:value="flexibleTemplateSettings.skinChallengeTargets"
            >
              <n-space :size="12" :wrap="true">
                <n-checkbox
                  v-for="option in skinChallengeTargetOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </n-checkbox>
              </n-space>
            </n-checkbox-group>
          </div>
          <div class="setting-item">
            <label class="setting-label">宝箱类型</label>
            <n-select
              v-model:value="flexibleTemplateSettings.boxType"
              :options="boxTypeOptions"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">开箱数量</label>
            <n-input-number
              v-model:value="flexibleTemplateSettings.boxCount"
              :min="10"
              :max="10000"
              :step="10"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">开箱目标积分</label>
            <n-input-number
              v-model:value="flexibleTemplateSettings.targetBoxPoints"
              :min="1"
              :max="1000000"
              :step="100"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">鱼竿类型</label>
            <n-select
              v-model:value="flexibleTemplateSettings.fishType"
              :options="fishTypeOptions"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">钓鱼数量（≥1，尾数一帧结清）</label>
            <n-input-number
              v-model:value="flexibleTemplateSettings.fishCount"
              :min="1"
              :max="10000"
              :step="1"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">招募数量</label>
            <n-input-number
              v-model:value="flexibleTemplateSettings.recruitCount"
              :min="10"
              :max="10000"
              :step="10"
              style="width: 100%"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">怪异塔次数</label>
            <n-input-number
              v-model:value="flexibleTemplateSettings.weirdTowerMaxClimb"
              :min="1"
              :max="10000"
              :precision="0"
              style="width: 100%"
            />
          </div>
        </div>

        <div
          v-if="
            flexibleTemplateTasks.includes('batchOpenBox') ||
            flexibleTemplateTasks.includes('batchOpenBoxByPoints') ||
            flexibleTemplateTasks.includes('batchFish') ||
            flexibleTemplateTasks.includes('batchRecruit')
          "
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">批量资源参数</div>
          <div class="flexible-settings-grid">
            <div
              v-if="flexibleTemplateTasks.includes('batchOpenBox')"
              class="setting-item"
            >
              <label class="setting-label">批量开箱宝箱类型</label>
              <n-select
                v-model:value="flexibleTemplateSettings.boxType"
                :options="boxTypeOptions"
              />
            </div>
            <div
              v-if="flexibleTemplateTasks.includes('batchOpenBox')"
              class="setting-item"
            >
              <label class="setting-label">批量开箱数量</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.boxCount"
                :min="10"
                :max="10000"
                :step="10"
                style="width: 100%"
              />
            </div>
            <div
              v-if="flexibleTemplateTasks.includes('batchOpenBoxByPoints')"
              class="setting-item"
            >
              <label class="setting-label">批量开箱目标积分</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.targetBoxPoints"
                :min="1"
                :max="1000000"
                :step="100"
                style="width: 100%"
              />
            </div>
            <div
              v-if="flexibleTemplateTasks.includes('batchFish')"
              class="setting-item"
            >
              <label class="setting-label">批量钓鱼鱼竿类型</label>
              <n-select
                v-model:value="flexibleTemplateSettings.fishType"
                :options="fishTypeOptions"
              />
            </div>
            <div
              v-if="flexibleTemplateTasks.includes('batchFish')"
              class="setting-item"
            >
              <label class="setting-label">批量钓鱼数量（≥1，尾数一帧结清）</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.fishCount"
                :min="1"
                :max="10000"
                :step="1"
                style="width: 100%"
              />
            </div>
            <div
              v-if="flexibleTemplateTasks.includes('batchRecruit')"
              class="setting-item"
            >
              <label class="setting-label">批量招募数量</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.recruitCount"
                :min="10"
                :max="10000"
                :step="10"
                style="width: 100%"
              />
            </div>
          </div>
        </div>

        <div
          v-if="flexibleTemplateTasks.includes('activityBuyBlackMarketWeek')"
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">
            黑市周奖励商品清单（默认勾选 2 个免费件 + 见面礼/惊喜礼/中级包/鱼竿包，可调整）
          </div>
          <div style="display: flex; gap: 12px; margin-bottom: 12px">
            <n-button
              size="small"
              :loading="blackMarketEditorLoading"
              @click="fetchBlackMarketEditorGoods"
            >
              拉取商品清单
            </n-button>
            <n-button size="small" @click="selectAllBlackMarketEditorGoods">
              全选未购
            </n-button>
            <n-button size="small" @click="clearBlackMarketEditorSelection">
              清空选择
            </n-button>
            <span
              style="margin-left: auto; font-size: 12px; align-self: center"
            >
              已选 {{ flexibleTemplateSettings.blackMarketGoodsKeys.length }} 件
            </span>
          </div>
          <n-alert
            v-if="
              blackMarketEditorGoods.length === 0 &&
              flexibleTemplateSettings.blackMarketGoodsKeys.length > 0
            "
            type="info"
            show-icon
            style="margin-bottom: 12px"
          >
            已保存清单：{{
              flexibleTemplateSettings.blackMarketGoodsTitles.join("、") ||
              "(无名称快照)"
            }}。拉取清单后可查看/调整勾选。
          </n-alert>
          <div
            v-if="blackMarketEditorLoading"
            style="text-align: center; padding: 12px; color: gray"
          >
            正在获取商品列表...
          </div>
          <n-checkbox-group
            v-else-if="blackMarketEditorGoods.length > 0"
            v-model:value="flexibleTemplateSettings.blackMarketGoodsKeys"
          >
            <div
              v-for="group in blackMarketEditorGroups"
              :key="group.activityId"
              style="margin-bottom: 12px"
            >
              <div style="font-weight: bold; margin-bottom: 6px">
                {{ group.label }}
              </div>
              <n-space :size="12" :wrap="true">
                <n-checkbox
                  v-for="goods in group.items"
                  :key="goods.key"
                  :value="goods.key"
                  :disabled="goods.soldOut"
                >
                  {{ goods.title }}
                  <n-tag
                    size="small"
                    :type="goods.price > 0 ? 'warning' : 'success'"
                  >
                    {{ goods.price > 0 ? `${goods.price} 金砖` : "免费" }}
                  </n-tag>
                  <span
                    v-if="goods.soldOut"
                    style="color: gray; font-size: 12px"
                  >
                    （已购满）
                  </span>
                </n-checkbox>
              </n-space>
            </div>
          </n-checkbox-group>
          <div
            v-else
            style="color: gray; font-size: 12px"
          >
            尚未拉取商品清单。请先在账号列表勾选至少一个账号，再点击「拉取商品清单」（商品定义全服一致，以第一个账号查询）。
          </div>
        </div>

        <div
          v-if="flexibleTemplateTasks.includes('batchFootballBet')"
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">盐杯竞猜参数</div>
          <div class="flexible-settings-grid">
            <div class="setting-item">
              <label class="setting-label">竞猜选项</label>
              <n-select
                v-model:value="flexibleTemplateSettings.footballPick"
                :options="footballPickOptions"
              />
            </div>
          </div>
        </div>

        <div
          v-if="flexibleTemplateTasks.includes('batchLegacyGiftSendEnhanced')"
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">
            批量功法残卷赠送参数
          </div>
          <div class="flexible-settings-grid">
            <div class="setting-item">
              <label class="setting-label">接收者ID</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.legacyRecipientId"
                :min="1"
                :show-button="false"
                style="width: 100%"
              />
            </div>
            <div class="setting-item">
              <label class="setting-label">赠送数量</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.legacyGiftQuantity"
                :min="1"
                :max="9999"
                style="width: 100%"
              />
            </div>
            <div class="setting-item">
              <label class="setting-label">安全密码（批量设置）</label>
              <n-input
                v-model:value="batchSettings.password"
                type="password"
                show-password-on="click"
                placeholder="请输入安全密码"
              />
            </div>
          </div>
        </div>

        <div
          v-if="flexibleTemplateTasks.includes('batchWarGuessCheer')"
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">月赛助威参数</div>
          <div class="flexible-settings-grid">
            <div class="setting-item">
              <label class="setting-label">俱乐部ID</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.warGuessLegionId"
                :min="1"
                :show-button="false"
                style="width: 100%"
              />
            </div>
            <div class="setting-item">
              <label class="setting-label">拍手器数量</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.warGuessCoin"
                :min="1"
                :max="20"
                style="width: 100%"
              />
            </div>
          </div>
        </div>

        <div
          v-if="flexibleTemplateTasks.includes('batchSeasonOutCheer')"
          class="flexible-conditional-settings"
        >
          <div class="flexible-conditional-settings__title">
            赛季淘汰赛助威参数
          </div>
          <div class="flexible-settings-grid">
            <div class="setting-item">
              <label class="setting-label">俱乐部ID</label>
              <n-input-number
                v-model:value="flexibleTemplateSettings.seasonOutCheerLegionId"
                :min="1"
                :show-button="false"
                style="width: 100%"
              />
            </div>
          </div>
          <div class="setting-hint">
            在「临时活动」标签页打开助威弹窗可查看助威名单（按淘汰赛胜场取前
            64）；每账号每届仅可助威一次，已助威的账号服务端会拒绝。
          </div>
        </div>
      </div>

      <div class="modal-actions flexible-editor-footer">
        <n-button
          @click="showFlexibleTemplateEditorModal = false"
          style="margin-right: 8px"
        >
          取消
        </n-button>
        <n-button type="primary" @click="saveFlexibleTemplate">
          保存模板
        </n-button>
      </div>
    </n-modal>

    <!-- Legacy Gift Modal -->
    <n-modal
      v-model:show="showLegacyGiftModal"
      preset="card"
      title="批量功法残卷赠送"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <!-- 接收者ID输入 -->
          <div class="setting-item">
            <label class="setting-label">接收者ID</label>
            <n-space>
              <n-input-number
                v-model:value="recipientIdInput"
                placeholder="ID"
                :show-button="false"
                @update:value="clearRecipientError"
                style="width: 180px"
              />
              <n-input
                v-model:value="securityPassword"
                placeholder="请输入安全密码"
                type="password"
                @input="clearRecipientError"
                style="width: 180px"
              />
              <n-button
                type="primary"
                @click="queryRecipientInfo"
                :disabled="
                  !recipientIdInput || isQueryingRecipient || !securityPassword
                "
              >
                查询
              </n-button>
            </n-space>
            <n-text
              v-if="recipientIdError"
              type="error"
              style="margin-top: 5px; display: block"
            >
              {{ recipientIdError }}
            </n-text>
          </div>

          <!-- 接收者信息展示 -->
          <div class="setting-item" v-if="recipientInfo">
            <label class="setting-label">接收者信息</label>
            <div
              class="recipient-info"
              style="
                background: #f7f8fa;
                padding: 16px;
                border-radius: 8px;
                border: 1px solid #e5e7eb;
                display: flex;
                align-items: flex-start;
                gap: 16px;
                transition: all 0.3s ease;
              "
            >
              <!-- 头像部分 -->
              <div
                class="avatar-container"
                style="
                  position: relative;
                  width: 80px;
                  height: 80px;
                  border-radius: 50%;
                  overflow: hidden;
                  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  transition: all 0.3s ease;
                "
              >
                <img
                  v-if="recipientInfo.avatarUrl && !avatarLoadError"
                  :src="recipientInfo.avatarUrl"
                  alt="角色头像"
                  style="
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                    transition: all 0.3s ease;
                  "
                  @error="handleAvatarError"
                  @load="handleAvatarLoad"
                />
                <!-- 头像加载失败或未设置时的 fallback -->
                <div
                  v-else
                  class="avatar-fallback"
                  style="
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    width: 100%;
                    height: 100%;
                    color: white;
                    font-size: 24px;
                    font-weight: bold;
                    text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
                  "
                >
                  {{ (recipientInfo.name || "未知角色")[0] || "?" }}
                </div>
                <!-- 加载指示器 -->
                <div
                  v-if="isAvatarLoading"
                  class="avatar-loading"
                  style="
                    position: absolute;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0, 0, 0, 0.5);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    border-radius: 50%;
                  "
                >
                  <div
                    class="loading-spinner"
                    style="
                      width: 30px;
                      height: 30px;
                      border: 3px solid rgba(255, 255, 255, 0.3);
                      border-top: 3px solid white;
                      border-radius: 50%;
                      animation: spin 1s linear infinite;
                    "
                  ></div>
                </div>
              </div>

              <!-- 角色信息部分 -->
              <div class="role-info" style="flex: 1; min-width: 0">
                <div
                  style="
                    margin-bottom: 12px;
                    font-size: 18px;
                    font-weight: bold;
                    color: #1d2129;
                    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
                  "
                >
                  {{ recipientInfo.name || "未知角色" }}
                </div>
                <div
                  class="role-info-grid"
                  style="
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 12px;
                  "
                >
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      角色ID
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.roleId }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      服务器
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.serverName }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      战力
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 16px; font-weight: 600; color: #667eea"
                    >
                      {{ recipientInfo.power }} {{ recipientInfo.powerUnit }}
                    </div>
                  </div>
                  <div class="info-item">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      军团
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.legionName || "无" }}
                    </div>
                  </div>
                  <div class="info-item" style="grid-column: 1 / -1">
                    <div
                      class="info-label"
                      style="
                        font-size: 12px;
                        color: #86909c;
                        margin-bottom: 2px;
                      "
                    >
                      军团ID
                    </div>
                    <div
                      class="info-value"
                      style="font-size: 14px; font-weight: 500; color: #1d2129"
                    >
                      {{ recipientInfo.legionId || "无" }}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 赠送数量 -->
          <div class="setting-item">
            <label class="setting-label">赠送数量</label>
            <n-input-number
              v-model:value="giftQuantity"
              :min="1"
              :max="1000"
              :step="1"
              placeholder="请输入赠送数量"
            />
          </div>
        </div>

        <!-- 操作按钮 -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showLegacyGiftModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button
            type="primary"
            @click="confirmLegacyGift"
            :disabled="!recipientIdInput || !recipientInfo"
          >
            开始赠送
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Helper Modal (开箱/钓鱼/招募/按积分开箱) -->
    <n-modal
      v-model:show="showHelperModal"
      preset="card"
      :title="helperModalTitle"
      style="width: 90%; max-width: 400px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item" v-if="helperType === 'box'">
            <label class="setting-label">宝箱类型</label>
            <n-select
              v-model:value="helperSettings.boxType"
              :options="boxTypeOptions"
              size="small"
            />
          </div>
          <div class="setting-item" v-if="helperType === 'fish'">
            <label class="setting-label">鱼竿类型</label>
            <n-select
              v-model:value="helperSettings.fishType"
              :options="fishTypeOptions"
              size="small"
            />
          </div>
          <div class="setting-item" v-if="helperType === 'pointsBox'">
            <label class="setting-label">目标积分</label>
            <n-input-number
              v-model:value="helperSettings.targetPoints"
              :min="1"
              :max="1000000"
              :step="100"
              size="small"
              style="width: 100%"
            />
          </div>
          <n-alert
            v-if="helperType === 'pointsBox'"
            type="info"
            style="margin-bottom: 12px"
          >
            开箱优先级: 木质宝箱(保留200个) → 青铜宝箱 → 黄金宝箱 → 铂金宝箱<br />
            积分: 木质=1分, 青铜=10分, 黄金=20分, 铂金=50分
          </n-alert>
          <div class="setting-item" v-if="helperType !== 'pointsBox'">
            <label class="setting-label">{{
              helperType === "fish" ? "钓鱼数量（≥1，尾数一帧结清）" : "消耗数量（10的倍数）"
            }}</label>
            <n-input-number
              v-model:value="helperSettings.count"
              :min="helperType === 'fish' ? 1 : 10"
              :max="10000"
              :step="helperType === 'fish' ? 1 : 10"
              size="small"
            />
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showHelperModal = false" style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="executeHelper">开始执行</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Dream Buy Modal -->
    <n-modal
      v-model:show="showDreamBuyModal"
      preset="card"
      title="梦境商品购买配置"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <n-alert type="info" show-icon style="margin-bottom: 12px">
            请勾选需要购买的商品。只会购买列表中存在的商品。
          </n-alert>

          <div style="display: flex; gap: 12px; margin-bottom: 12px">
            <n-button size="small" type="warning" @click="selectGoldItems">
              一键勾选金币商品
            </n-button>
            <n-button size="small" @click="selectAllItems"> 全选所有 </n-button>
            <n-button size="small" @click="clearAllItems"> 清空选择 </n-button>
          </div>

          <div
            v-for="(merchant, id) in merchantConfig"
            :key="id"
            style="margin-bottom: 16px"
          >
            <div style="font-weight: bold; margin-bottom: 8px">
              {{ merchant.name }}
            </div>
            <n-grid :cols="3" :x-gap="12" :y-gap="8">
              <n-grid-item v-for="(item, index) in merchant.items" :key="index">
                <n-checkbox
                  :value="`${id}-${index}`"
                  :checked="dreamBuyList.includes(`${id}-${index}`)"
                  @update:checked="
                    (checked) => toggleDreamItem(`${id}-${index}`, checked)
                  "
                >
                  {{ item }}
                </n-checkbox>
              </n-grid-item>
            </n-grid>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showDreamBuyModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveDreamBuyConfig"
            >保存配置</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- BlackMarket Goods Select Modal -->
    <n-modal
      v-model:show="showBlackMarketModal"
      preset="card"
      title="黑市周奖励 - 选择购买商品"
      style="width: 90%; max-width: 640px"
    >
      <div class="settings-content">
        <n-alert type="info" show-icon style="margin-bottom: 12px">
          商品清单来自账号「{{ blackMarketPreviewToken }}」，执行时每个账号会自动跳过自己已购的商品。金砖不足时先领罐子，仍不足会从最贵的勾选商品开始放弃。
        </n-alert>

        <div
          v-if="blackMarketLoading"
          style="text-align: center; padding: 24px; color: gray"
        >
          正在获取商品列表...
        </div>

        <template v-else>
          <div style="display: flex; gap: 12px; margin-bottom: 12px">
            <n-button size="small" @click="selectAllBlackMarketGoods">
              全选未购商品
            </n-button>
            <n-button size="small" @click="clearBlackMarketSelection">
              清空选择
            </n-button>
            <span
              style="margin-left: auto; font-size: 12px; align-self: center"
            >
              已选 {{ blackMarketSelectedKeys.length }} 件
            </span>
          </div>

          <div
            v-for="group in blackMarketGoodsGroups"
            :key="group.activityId"
            style="margin-bottom: 16px"
          >
            <div style="font-weight: bold; margin-bottom: 8px">
              {{ group.label }}
            </div>
            <div
              v-for="goods in group.items"
              :key="goods.key"
              style="display: flex; align-items: center; margin-bottom: 6px"
            >
              <n-checkbox
                :checked="blackMarketSelectedKeys.includes(goods.key)"
                :disabled="goods.soldOut"
                @update:checked="
                  (checked) => toggleBlackMarketGoods(goods.key, checked)
                "
              >
                {{ goods.title }}
                <n-tag
                  size="small"
                  :type="goods.price > 0 ? 'warning' : 'success'"
                  style="margin-left: 4px"
                >
                  {{ goods.price > 0 ? `${goods.price} 金砖` : "免费" }}
                </n-tag>
                <span
                  v-if="goods.soldOut"
                  style="color: gray; font-size: 12px; margin-left: 4px"
                >
                  （已购满）
                </span>
              </n-checkbox>
            </div>
          </div>
        </template>

        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showBlackMarketModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button
            type="primary"
            :disabled="
              blackMarketLoading || blackMarketSelectedKeys.length === 0
            "
            @click="confirmBlackMarketPurchase"
          >
            开始执行（{{ blackMarketSelectedKeys.length }} 件）
          </n-button>
        </div>
      </div>
    </n-modal>

    <!-- Tasks List Modal -->
    <n-modal
      v-model:show="showTasksModal"
      preset="card"
      title="定时任务列表"
      style="width: 90%; max-width: 800px"
    >
      <div class="tasks-list" style="max-height: 600px; overflow-y: auto">
        <div
          v-for="task in scheduledTasks"
          :key="task.id"
          class="task-item"
          style="
            margin-bottom: 16px;
            padding: 12px;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
          "
        >
          <div
            style="
              display: flex;
              justify-content: space-between;
              align-items: center;
              margin-bottom: 8px;
            "
          >
            <div style="font-weight: bold">{{ task.name }}</div>
            <n-switch
              v-model:value="task.enabled"
              @update:value="toggleTaskEnabled(task.id, $event)"
            >
            </n-switch>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">运行类型：</span>
            <span>{{
              task.runType === "daily" ? "每天固定时间" : "Cron表达式"
            }}</span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">运行时间：</span>
            <span>{{
              task.runType === "daily" ? task.runTime : task.cronExpression
            }}</span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">下次执行：</span>
            <span
              :style="{
                fontWeight: 'bold',
                color: taskCountdowns[task.id]?.isNearExecution
                  ? '#ff4d4f'
                  : '#1677ff',
              }"
            >
              {{
                task.enabled
                  ? taskCountdowns[task.id]?.formatted || "计算中..."
                  : "已禁用"
              }}
            </span>
          </div>
          <div style="margin-bottom: 4px">
            <span style="color: #6b7280">选中账号：</span>
            <span>{{ task.selectedTokens.length }} 个</span>
          </div>
          <div style="margin-bottom: 8px">
            <span style="color: #6b7280">选中任务：</span>
            <span>{{ task.selectedTasks.length }} 个</span>
          </div>
          <div style="display: flex; gap: 8px">
            <n-button size="tiny" @click="editTask(task)"> 编辑 </n-button>
            <n-button size="tiny" type="error" @click="deleteTask(task.id)">
              删除
            </n-button>
            <n-button
              size="tiny"
              type="info"
              secondary
              :loading="executingTaskIds.includes(task.id)"
              @click="manualExecuteTask(task)"
            >
              立即执行
            </n-button>
          </div>
        </div>
        <div
          v-if="scheduledTasks.length === 0"
          style="text-align: center; padding: 24px; color: #6b7280"
        >
          暂无定时任务
        </div>
      </div>
    </n-modal>

    <!-- Task Modal -->
    <n-modal
      v-model:show="showTaskModal"
      preset="card"
      :title="editingTask ? '编辑定时任务' : '新增定时任务'"
      style="width: 90%; max-width: 600px"
    >
      <div class="settings-content">
        <div class="settings-grid">
          <div class="setting-item">
            <label class="setting-label">任务名称</label>
            <n-input
              v-model:value="taskForm.name"
              placeholder="请输入任务名称"
            />
          </div>
          <div class="setting-item">
            <label class="setting-label">运行类型</label>
            <n-radio-group
              v-model:value="taskForm.runType"
              @update:value="resetRunType"
            >
              <n-radio value="daily">每天固定时间</n-radio>
              <n-radio value="cron">Cron表达式</n-radio>
            </n-radio-group>
          </div>
          <div class="setting-item" v-if="taskForm.runType === 'daily'">
            <label class="setting-label">运行时间</label>
            <n-time-picker v-model:value="taskForm.runTime" format="HH:mm" />
          </div>
          <div class="setting-item" v-if="taskForm.runType === 'cron'">
            <label class="setting-label">Cron表达式</label>
            <n-input
              v-model:value="taskForm.cronExpression"
              placeholder="请输入Cron表达式"
              @input="parseCronExpression"
            />

            <!-- Cron表达式解析结果 -->
            <div class="cron-parser" v-if="taskForm.cronExpression">
              <div v-if="cronValidation.valid" class="cron-validation success">
                <n-text type="success">✓ {{ cronValidation.message }}</n-text>
              </div>
              <div v-else class="cron-validation error">
                <n-text type="error">✗ {{ cronValidation.message }}</n-text>
              </div>

              <!-- 未来执行时间 -->
              <div
                v-if="cronValidation.valid && cronNextRuns.length > 0"
                class="cron-next-runs"
              >
                <h4>未来5次执行时间：</h4>
                <ul>
                  <li v-for="(run, index) in cronNextRuns" :key="index">
                    {{ run }}
                  </li>
                </ul>
              </div>
            </div>
          </div>
          <div class="setting-item">
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 8px;
              "
            >
              <label class="setting-label">选择账号</label>
              <n-space size="small">
                <n-button size="small" @click="selectAllTokens">
                  全选
                </n-button>
                <n-button size="small" @click="deselectAllTokens">
                  全不选
                </n-button>
              </n-space>
            </div>

            <!-- 分组快速选择 (仅在定时任务中显示) -->
            <div style="margin-bottom: 12px">
              <div
                style="
                  display: flex;
                  justify-content: space-between;
                  align-items: center;
                  margin-bottom: 8px;
                "
              >
                <div style="font-size: 12px; color: #86909c">
                  快速选择分组：
                </div>
                <n-button
                  type="primary"
                  size="tiny"
                  text
                  @click="showGroupManageModal = true"
                >
                  管理分组
                </n-button>
              </div>
              <div
                v-if="tokenGroups.length === 0"
                style="font-size: 12px; color: #ccc"
              >
                暂无分组
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <n-button
                  v-for="group in tokenGroups"
                  :key="group.id"
                  size="small"
                  :type="
                    taskScheduleSelectedGroupIds.includes(group.id)
                      ? 'primary'
                      : 'default'
                  "
                  @click="
                    () => {
                      const index = taskScheduleSelectedGroupIds.indexOf(
                        group.id,
                      );
                      const groupTokenIds = getValidGroupTokenIds(group.id);

                      if (index > -1) {
                        // 取消选择该分组
                        taskScheduleSelectedGroupIds.splice(index, 1);
                        taskForm.selectedTokens =
                          taskForm.selectedTokens.filter(
                            (id) => !groupTokenIds.includes(id),
                          );
                      } else {
                        // 选择该分组
                        taskScheduleSelectedGroupIds.push(group.id);
                        groupTokenIds.forEach((id) => {
                          if (!taskForm.selectedTokens.includes(id)) {
                            taskForm.selectedTokens.push(id);
                          }
                        });
                      }
                    }
                  "
                  :style="{
                    borderColor: group.color,
                  }"
                >
                  {{ group.name }}
                </n-button>
              </div>
            </div>

            <n-checkbox-group v-model:value="taskForm.selectedTokens">
              <n-grid :cols="2" :x-gap="12" :y-gap="8">
                <n-grid-item v-for="token in sortedTokens" :key="token.id">
                  <n-checkbox :value="token.id">{{ token.name }}</n-checkbox>
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
          </div>
          <div class="setting-item">
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 8px;
              "
            >
              <label class="setting-label">选择任务</label>
              <n-space size="small">
                <n-button size="small" @click="selectAllTasks"> 全选 </n-button>
                <n-button size="small" @click="deselectAllTasks">
                  全不选
                </n-button>
              </n-space>
            </div>

            <n-checkbox-group v-model:value="taskForm.selectedTasks">
              <n-tabs
                type="line"
                animated
                size="small"
                pane-style="padding-top: 12px;"
                default-value="daily"
              >
                <n-tab-pane
                  v-for="group in taskGroupDefinitions"
                  :key="group.name"
                  :name="group.name"
                  :tab="group.label"
                >
                  <n-grid :cols="2" :x-gap="12" :y-gap="8">
                    <n-grid-item
                      v-for="task in groupedAvailableTasks[group.name]"
                      :key="task.value"
                    >
                      <n-checkbox :value="task.value">{{
                        task.label
                      }}</n-checkbox>
                    </n-grid-item>
                  </n-grid>
                </n-tab-pane>

                <n-tab-pane
                  v-if="
                    groupedAvailableTasks['other'] &&
                    groupedAvailableTasks['other'].length > 0
                  "
                  name="other"
                  tab="其他"
                >
                  <n-grid :cols="2" :x-gap="12" :y-gap="8">
                    <n-grid-item
                      v-for="task in groupedAvailableTasks['other']"
                      :key="task.value"
                    >
                      <n-checkbox :value="task.value">{{
                        task.label
                      }}</n-checkbox>
                    </n-grid-item>
                  </n-grid>
                </n-tab-pane>
              </n-tabs>
            </n-checkbox-group>
          </div>
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showTaskModal = false" style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveTask">保存</n-button>
        </div>
      </div>
    </n-modal>

    <!-- Batch Settings Modal -->
    <n-modal
      v-model:show="showBatchSettingsModal"
      preset="card"
      title="任务设置"
      style="width: 90%; max-width: 700px"
    >
      <div class="settings-content">
        <n-grid :cols="2" :x-gap="24">
          <!-- 左列：批量操作设置 -->
          <n-grid-item>
            <n-divider title-placement="left" style="margin: 1px 0 8px 0"
              >批量操作设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">开箱数量(10倍)</label>
                <n-input-number
                  v-model:value="batchSettings.boxCount"
                  :min="10"
                  :max="10000"
                  :step="10"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">钓鱼数量(≥1)</label>
                <n-input-number
                  v-model:value="batchSettings.fishCount"
                  :min="1"
                  :max="10000"
                  :step="1"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">招募数量(10倍)</label>
                <n-input-number
                  v-model:value="batchSettings.recruitCount"
                  :min="10"
                  :max="10000"
                  :step="10"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">默认宝箱类型</label>
                <n-select
                  v-model:value="batchSettings.defaultBoxType"
                  :options="boxTypeOptions"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">默认鱼竿类型</label>
                <n-select
                  v-model:value="batchSettings.defaultFishType"
                  :options="fishTypeOptions"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">按积分开箱目标</label>
                <n-input-number
                  v-model:value="batchSettings.targetBoxPoints"
                  :min="1"
                  :max="1000000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">梦境商品购买配置</label>
                <n-button size="small" @click="openDreamBuyModal"
                  >点击配置</n-button
                >
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >智能竞技场设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">智能竞技场模式</label>
                <n-select
                  v-model:value="batchSettings.smartArenaMode"
                  :options="smartArenaModeOptions"
                  size="small"
                  style="width: 180px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">竞技场阵容</label>
                <n-select
                  v-model:value="batchSettings.arenaFormation"
                  :options="arenaFormationOptions"
                  size="small"
                  style="width: 180px"
                />
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >功法赠送设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">接收者ID</label>
                <n-input-number
                  v-model:value="batchSettings.receiverId"
                  placeholder="ID"
                  size="small"
                  style="width: 100px"
                  :show-button="false"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">密码</label>
                <n-input
                  v-model:value="batchSettings.password"
                  type="password"
                  placeholder="密码"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
          </n-grid-item>
          <!-- 右列：延迟与连接设置 -->
          <n-grid-item>
            <n-divider title-placement="left" style="margin: 1px 0 8px 0"
              >延迟设置(ms)</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">命令延迟</label>
                <n-input-number
                  v-model:value="batchSettings.commandDelay"
                  :min="0"
                  :max="2000"
                  :step="50"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">任务间延迟</label>
                <n-input-number
                  v-model:value="batchSettings.taskDelay"
                  :min="0"
                  :max="2000"
                  :step="50"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">操作延迟</label>
                <n-input-number
                  v-model:value="batchSettings.actionDelay"
                  :min="0"
                  :max="2000"
                  :step="50"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">战斗延迟</label>
                <n-input-number
                  v-model:value="batchSettings.battleDelay"
                  :min="0"
                  :max="2000"
                  :step="50"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">长延迟</label>
                <n-input-number
                  v-model:value="batchSettings.longDelay"
                  :min="1000"
                  :max="10000"
                  :step="500"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >连接设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">最大并发数</label>
                <n-input-number
                  v-model:value="batchSettings.maxActive"
                  :min="1"
                  :max="20"
                  :step="1"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">连接超时(ms)</label>
                <n-input-number
                  v-model:value="batchSettings.connectionTimeout"
                  :min="1000"
                  :max="30000"
                  :step="1000"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">限流重试间隔(秒)</label>
                <n-input-number
                  v-model:value="rateLimitRetrySec"
                  :min="5"
                  :max="600"
                  :step="5"
                  size="small"
                  style="width: 100px"
                  @update:value="saveRateLimitRetrySec"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">登录错峰间隔(ms)</label>
                <n-input-number
                  v-model:value="loginStaggerMs"
                  :min="50"
                  :max="5000"
                  :step="50"
                  size="small"
                  style="width: 100px"
                  @update:value="saveLoginStaggerMs"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">重连等待(ms)</label>
                <n-input-number
                  v-model:value="batchSettings.reconnectDelay"
                  :min="100"
                  :max="5000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
            <n-divider title-placement="left" style="margin: 12px 0 8px 0"
              >系统设置</n-divider
            >
            <div class="settings-grid">
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">列表每行数量</label>
                <n-input-number
                  v-model:value="batchSettings.tokenListColumns"
                  :min="1"
                  :max="10"
                  :step="1"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">最大日志条目</label>
                <n-input-number
                  v-model:value="batchSettings.maxLogEntries"
                  :min="100"
                  :max="2000"
                  :step="100"
                  size="small"
                  style="width: 100px"
                />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
              >
                <label class="setting-label">定时刷新页面</label>
                <n-switch v-model:value="batchSettings.enableRefresh" />
              </div>
              <div
                class="setting-item"
                style="
                  flex-direction: row;
                  justify-content: space-between;
                  align-items: center;
                "
                v-if="batchSettings.enableRefresh"
              >
                <label class="setting-label">刷新间隔(分钟)</label>
                <n-input-number
                  v-model:value="batchSettings.refreshInterval"
                  :min="10"
                  :max="1440"
                  :step="30"
                  size="small"
                  style="width: 100px"
                />
              </div>
            </div>
          </n-grid-item>
        </n-grid>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button
            @click="showBatchSettingsModal = false"
            style="margin-right: 12px"
            >取消</n-button
          >
          <n-button type="primary" @click="saveBatchSettings"
            >保存设置</n-button
          >
        </div>
      </div>
    </n-modal>

    <!-- War Guess Modal -->
    <n-modal
      v-model:show="showWarGuessModal"
      preset="card"
      title="月赛助威"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <div class="settings-grid" style="display: block">
          <div
            style="
              margin-bottom: 16px;
              display: flex;
              align-items: center;
              gap: 12px;
            "
          >
            <span style="font-size: 16px">拍手器:</span>
            <n-input-number
              v-model:value="warGuessCoin"
              placeholder="拍手器"
              :min="1"
              :max="20"
              style="width: 120px"
            >
            </n-input-number>
            <n-button
              type="primary"
              @click="handleWarGuessCheer"
              :disabled="!selectedWarGuessLegionId || isRunning"
            >
              助威
            </n-button>
            <n-button @click="fetchWarGuessRank" :loading="warGuessLoading">
              刷新数据
            </n-button>
          </div>

          <n-data-table
            :columns="warGuessColumns"
            :data="warGuessList"
            :loading="warGuessLoading"
            :row-key="(row) => row.id"
            :checked-row-keys="
              selectedWarGuessLegionId ? [selectedWarGuessLegionId] : []
            "
            @update:checked-row-keys="
              (keys) => (selectedWarGuessLegionId = keys[0])
            "
            :row-props="warGuessRowProps"
            style="height: 400px; flex: 1"
            flex-height
          />
        </div>
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showWarGuessModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- 赛季淘汰赛助威（天工投票）Modal -->
    <n-modal
      v-model:show="showSeasonOutCheerModal"
      preset="card"
      title="赛季淘汰赛助威"
      style="width: 90%; max-width: 860px"
    >
      <div class="settings-content">
        <div
          style="
            margin-bottom: 16px;
            display: flex;
            align-items: center;
            gap: 12px;
          "
        >
          <n-button
            type="primary"
            @click="handleSeasonOutCheer"
            :disabled="!selectedSeasonOutCheerLegionId || isRunning"
          >
            对选中账号助威
          </n-button>
          <n-button
            @click="fetchSeasonOutCheerRank"
            :loading="seasonOutCheerLoading"
          >
            刷新数据
          </n-button>
          <span style="color: #86909c; font-size: 12px">
            名单 = 赛季淘汰赛排行按胜场取前 64；每账号每届仅可助威一次
          </span>
        </div>

        <n-data-table
          :columns="seasonOutCheerColumns"
          :data="seasonOutCheerList"
          :loading="seasonOutCheerLoading"
          :row-key="(row) => row.id"
          :checked-row-keys="
            selectedSeasonOutCheerLegionId
              ? [selectedSeasonOutCheerLegionId]
              : []
          "
          @update:checked-row-keys="
            (keys) => (selectedSeasonOutCheerLegionId = keys[0])
          "
          :row-props="seasonOutCheerRowProps"
          style="height: 440px; flex: 1"
          flex-height
        />
      </div>
      <div class="modal-actions" style="margin-top: 20px; text-align: right">
        <n-button @click="showSeasonOutCheerModal = false">关闭</n-button>
      </div>
    </n-modal>

    <!-- Token Group Management Modal -->
    <n-modal
      v-model:show="showGroupManageModal"
      preset="card"
      title="分组管理"
      style="width: 90%; max-width: 800px"
    >
      <div class="settings-content">
        <!-- 创建新分组 -->
        <n-divider title-placement="left" style="margin: 0 0 16px 0">
          创建新分组
        </n-divider>
        <div style="margin-bottom: 24px">
          <div
            style="
              display: flex;
              gap: 12px;
              align-items: center;
              margin-bottom: 12px;
              flex-wrap: wrap;
            "
          >
            <n-input
              v-model:value="newGroupName"
              placeholder="输入分组名称"
              style="width: 200px"
              size="small"
            />
            <div style="display: flex; gap: 8px; align-items: center">
              <span style="font-size: 12px">选择颜色:</span>
              <div style="display: flex; gap: 6px">
                <div
                  v-for="color in groupColors"
                  :key="color"
                  :style="{
                    width: '24px',
                    height: '24px',
                    backgroundColor: color,
                    borderRadius: '4px',
                    border:
                      newGroupColor === color
                        ? '3px solid #000'
                        : '2px solid #ddd',
                    cursor: 'pointer',
                    transition: 'transform 0.2s',
                  }"
                  @click="newGroupColor = color"
                  @mouseover="$event.target.style.transform = 'scale(1.1)'"
                  @mouseleave="$event.target.style.transform = 'scale(1)'"
                />
              </div>
            </div>
            <n-button type="primary" size="small" @click="createNewGroup">
              创建分组
            </n-button>
          </div>

          <!-- 选择包含的账号 -->
          <div
            style="
              background: #f9f9f9;
              padding: 12px;
              border-radius: 8px;
              border: 1px solid #eee;
            "
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                margin-bottom: 8px;
              "
            >
              <span style="font-size: 13px; font-weight: bold"
                >包含账号 ({{ newGroupSelectedTokens.length }})</span
              >
              <n-space size="small">
                <n-button size="tiny" @click="selectAllNewGroup">全选</n-button>
                <n-button size="tiny" @click="deselectAllNewGroup"
                  >全不选</n-button
                >
              </n-space>
            </div>
            <div style="max-height: 150px; overflow-y: auto">
              <n-checkbox-group v-model:value="newGroupSelectedTokens">
                <n-grid :cols="3" :x-gap="12" :y-gap="8">
                  <n-grid-item v-for="token in sortedTokens" :key="token.id">
                    <n-checkbox :value="token.id">{{ token.name }}</n-checkbox>
                  </n-grid-item>
                </n-grid>
              </n-checkbox-group>
            </div>
          </div>
        </div>

        <!-- 分组列表 -->
        <n-divider title-placement="left" style="margin: 0 0 16px 0">
          分组列表
        </n-divider>
        <div
          style="
            max-height: 500px;
            overflow-y: auto;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 12px;
          "
        >
          <div
            v-for="group in tokenGroups"
            :key="group.id"
            style="
              padding: 12px;
              border: 1px solid #e5e7eb;
              border-radius: 6px;
              margin-bottom: 12px;
              background: #fafafa;
            "
          >
            <div
              style="
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 12px;
              "
            >
              <div style="flex: 1">
                <!-- 编辑模式 -->
                <div
                  v-if="editingGroupId === group.id"
                  style="display: flex; gap: 8px"
                >
                  <n-input
                    v-model:value="editingGroupName"
                    placeholder="分组名称"
                    size="small"
                    style="width: 150px"
                  />
                  <div style="display: flex; gap: 6px; align-items: center">
                    <div
                      v-for="color in groupColors"
                      :key="color"
                      :style="{
                        width: '20px',
                        height: '20px',
                        backgroundColor: color,
                        borderRadius: '4px',
                        border:
                          editingGroupColor === color
                            ? '3px solid #000'
                            : '2px solid #ddd',
                        cursor: 'pointer',
                      }"
                      @click="editingGroupColor = color"
                    />
                  </div>
                  <n-button
                    size="small"
                    type="primary"
                    @click="saveEditGroup"
                    style="width: 60px"
                  >
                    保存
                  </n-button>
                  <n-button
                    size="small"
                    @click="cancelEditGroup"
                    style="width: 60px"
                  >
                    取消
                  </n-button>
                </div>
                <!-- 显示模式 -->
                <div v-else>
                  <div
                    style="
                      display: flex;
                      align-items: center;
                      gap: 8px;
                      margin-bottom: 8px;
                    "
                  >
                    <div
                      :style="{
                        width: '16px',
                        height: '16px',
                        backgroundColor: group.color,
                        borderRadius: '3px',
                      }"
                    />
                    <span style="font-weight: 500; font-size: 14px">
                      {{ group.name }}
                    </span>
                    <n-tag size="small" type="info">
                      {{ getValidGroupTokenIds(group.id).length }} 个账号
                    </n-tag>
                  </div>
                  <div
                    style="
                      display: flex;
                      gap: 4px;
                      flex-wrap: wrap;
                      margin-bottom: 8px;
                    "
                  >
                    <div
                      v-for="tokenId in getValidGroupTokenIds(group.id)"
                      :key="tokenId"
                      style="
                        padding: 2px 8px;
                        background: white;
                        border: 1px solid #ddd;
                        border-radius: 4px;
                        font-size: 12px;
                        display: flex;
                        align-items: center;
                        gap: 4px;
                      "
                    >
                      {{ tokens.find((t) => t.id === tokenId)?.name }}
                      <n-button
                        size="tiny"
                        type="error"
                        text
                        @click="removeTokenFromSelectedGroup(group.id, tokenId)"
                      >
                        ×
                      </n-button>
                    </div>
                  </div>
                  <!-- 添加token到分组 -->
                  <div style="margin-bottom: 8px">
                    <n-select
                      placeholder="添加账号到分组"
                      size="small"
                      filterable
                      :options="
                        tokens
                          .filter(
                            (t) =>
                              !getValidGroupTokenIds(group.id).includes(t.id),
                          )
                          .map((t) => ({ label: t.name, value: t.id }))
                      "
                      @update:value="
                        (tokenId) => {
                          if (tokenId) {
                            addTokenToSelectedGroup(group.id, tokenId);
                          }
                        }
                      "
                    />
                  </div>
                </div>
              </div>

              <!-- 操作按钮 -->
              <div
                style="display: flex; gap: 8px"
                v-if="editingGroupId !== group.id"
              >
                <n-button size="small" @click="startEditGroup(group.id)">
                  编辑
                </n-button>
                <n-button
                  size="small"
                  type="error"
                  @click="deleteGroup(group.id)"
                >
                  删除
                </n-button>
              </div>
            </div>
          </div>

          <div
            v-if="tokenGroups.length === 0"
            style="text-align: center; padding: 24px; color: #86909c"
          >
            暂无分组，请创建一个新分组
          </div>
        </div>

        <!-- 关闭按钮 -->
        <div class="modal-actions" style="margin-top: 20px; text-align: right">
          <n-button @click="showGroupManageModal = false">关闭</n-button>
        </div>
      </div>
    </n-modal>

    <!-- 400340 限流暂停弹窗（全局阻塞式，必须手动确认） -->
    <n-modal
      v-model:show="showRateLimitModal"
      preset="card"
      title="🚦 遇到 IP 限流"
      style="max-width: 420px"
      :mask-closable="false"
      :closable="false"
      :auto-focus="true"
    >
      <div style="padding: 8px 4px 16px 4px; line-height: 1.7">
        <p>
          服务端检测到当前 IP 被限流<template v-if="rateLimitPauseInfo?.code"
            >（错误码 <code>{{ rateLimitPauseInfo.code }}</code>）</template
          >，正在后台自动重试。
        </p>
        <p style="margin-top: 8px">
          <strong>触发账号:</strong>
          <span style="font-family: monospace">{{
            rateLimitPauseInfo?.tokenName || rateLimitPauseInfo?.tokenId || "-"
          }}</span>
        </p>
        <p>
          <strong>触发命令:</strong>
          <span style="font-family: monospace">{{ rateLimitPauseInfo?.cmd }}</span>
        </p>
        <p style="margin-top: 12px; color: #d05050">
          如方便，请断网重连或切换 VPN 更换 IP，即可立刻解除限流；后台会按「限流重试间隔」（默认
          20 秒，可在批量设置里调 5~600 秒）自动重试，最多等 15 分钟，成功后弹窗自动关闭。
        </p>
        <p style="margin-top: 8px; color: #d05050">
          限流按 IP 计：批量任务已全局暂停取新号，冷却结束后自动错峰恢复，不会在配额刚回来时
          又涌出一波新登录。
        </p>
      </div>
      <div
        class="modal-actions"
        style="text-align: right; display: flex; gap: 8px; justify-content: flex-end"
      >
        <n-button @click="handleRateLimitAbandon">放弃</n-button>
        <n-button type="warning" @click="handleRateLimitResume">
          ✅ 已更换 IP，立即重试
        </n-button>
      </div>
    </n-modal>
    <!-- 怪异塔助力界面（怪异塔栏目的「打开助力界面」按钮打开）
         display-directive="show" 让内容常驻：关掉弹窗不会丢掉执行日志和进行中的状态 -->
    <n-modal
      v-model:show="showShareAssistModal"
      preset="card"
      title="怪异塔助力"
      style="width: 1100px; max-width: 94vw"
      display-directive="show"
    >
      <!-- 内容高于视口时整体可滚，避免小屏上弹窗顶出屏幕 -->
      <div style="max-height: 76vh; overflow: auto">
        <WeirdTowerShareCard embedded />
      </div>
    </n-modal>

    <!-- 月度任务「月末强制提醒」（2026-11-01）：只有「我知道了」能关 ——
         mask 不可点、无右上角 X、ESC 无效，保证每月最后一天没做完月度任务的人必须看见 -->
    <n-modal
      v-model:show="showMonthEndReminder"
      preset="card"
      :title="monthEndReminderTitle"
      style="max-width: 460px"
      :mask-closable="false"
      :closable="false"
      :close-on-esc="false"
      :block-scroll="true"
      :auto-focus="true"
    >
      <div style="padding: 4px 2px 8px 2px; line-height: 1.7">
        <p style="margin-bottom: 12px">
          代表角色：
          <strong>{{ monthEndReminder?.tokenName }}</strong>
          <span style="color: #888">
            （服务器 {{ monthEndReminder?.serverId }} / roleId
            {{ monthEndReminder?.roleId }}）
          </span>
        </p>

        <div
          v-for="item in monthEndReminder?.items || []"
          :key="item.key"
          style="margin-bottom: 14px"
        >
          <div
            style="
              display: flex;
              justify-content: space-between;
              margin-bottom: 4px;
            "
          >
            <strong>{{ item.label }}</strong>
            <span
              :style="{
                color: item.done ? '#18a058' : '#d05050',
                fontWeight: 600,
              }"
            >
              {{ item.num }} / {{ item.target
              }}{{ item.done ? "（已完成）" : "（未完成）" }}
            </span>
          </div>
          <n-progress
            type="line"
            :percentage="item.percent"
            :status="item.done ? 'success' : 'error'"
            :show-indicator="false"
            :height="8"
          />
        </div>

        <p
          v-if="(monthEndReminder?.missingItems || []).length"
          style="margin-top: 14px; color: #d05050"
        >
          <strong>未完成项：</strong>{{ monthEndMissingText }}
        </p>
        <p v-else style="margin-top: 14px; color: #18a058">
          <strong>两项都已达标</strong>，本次无需补齐。
        </p>
        <p
          v-if="!monthEndReminder?.allDone"
          style="margin-top: 12px"
        >
          月度任务按<b>账号</b>统计，同账号下所有角色进度一致。请关闭本框后到上方
          <b>「月度」</b>标签点 <b>「一键钓鱼补齐」</b> /
          <b>「一键竞技场补齐」</b> 补齐。
        </p>
        <p
          v-if="!monthEndReminder?.allDone"
          style="margin-top: 8px; color: #888"
        >
          注：竞技场任务仅在 <b>6:00-22:00</b> 开放；若今天已过 22:00，竞技场本次将无法补齐。
        </p>
      </div>
      <div style="text-align: right">
        <n-button type="warning" @click="showMonthEndReminder = false">
          我知道了
        </n-button>
      </div>
    </n-modal>

    <!-- 金鱼限流弹框已统一到全局 400340 限流弹窗（见上方「🚦 遇到 IP 限流」），此处不再单独弹框 -->
  </div>
</template>

<script setup>
// Import required dependencies
import {
  ref,
  computed,
  nextTick,
  reactive,
  watch,
  onMounted,
  onBeforeUnmount,
  h,
} from "vue";
import { useTokenStore, gameTokens, tokenGroups } from "@/stores/tokenStore";
import { $emit } from "@/stores/events/index.ts";
import { DailyTaskRunner } from "@/utils/dailyTaskRunner";
import {
  getErrorDetails,
  getRateLimitRetryMs,
  is400340Error,
  isRateLimitError,
  RATE_LIMIT_MAX_RETRIES,
  runWithRateLimitRetry,
  wrapTokenStoreWithConnectionRetry,
} from "@/utils/helperTaskRunner";
import { preloadQuestions } from "@/utils/studyQuestionsFromJSON.js";
import { useDialog, useMessage } from "naive-ui";
import { Copy, Settings } from "@vicons/ionicons5";
import { DEFAULT_WEIRD_TOWER_MAX_CLIMB } from "@/utils/towerClimbLimit.js";
import { compareTokensByServerAndRole } from "@/utils/tokenSort.js";
import {
  FLEXIBLE_TEMPLATE_STORAGE_KEY,
  createSharedConnectionCoordinator,
  defaultFlexibleTemplateSettings,
  flexibleTaskGroups,
  getFlexibleTask,
  getFlexibleTemplateTaskCount,
  normalizeFlexibleTemplate,
  parseFlexibleTemplates,
  runWithBoundedConcurrency,
} from "@/utils/batch/flexibleTemplate.js";
import { ipRateLimitGate } from "@/utils/batch/ipRateLimitGate.js";
import { getStableTokenKey } from "@/utils/token";
import {
  diffPoolSelection,
  normalizeAssistPlan,
  setAssistPool,
  upsertReceivers,
} from "@/utils/weirdTowerSharePlan.js";
import {
  readCycleRuntime,
  weirdTowerAssistPlan,
  writeAssistPlan,
} from "@/stores/weirdTowerAssist";
import { getWeirdTowerCycleKey } from "@/utils/weirdTowerShareWindow.js";
import { copyToClipboard } from "@/utils/clubBattleUtils";
import {
  buildGroupExport,
  serializeGroupExport,
  downloadJson,
  defaultExportFilename,
} from "@/utils/groupExport";
import WeirdTowerShareCard from "@/components/cards/WeirdTowerShareCard.vue";

// Import batch task modules
import {
  // Constants
  boxTypeOptions,
  fishTypeOptions,
  formationOptions,
  bossTimesOptions,
  availableTasks,
  FISH_TARGET,
  ARENA_TARGET,
  taskColumns,
  defaultSettings,
  defaultBatchSettings,
  defaultTemplate,
  defaultTaskForm,
  defaultHelperSettings,
  defaultSkinChallengeTargets,
  arenaFormationOptions,
  currentFormationOptions,
  skinChallengeTargetOptions,
  smartArenaModeOptions,
  // Cron utilities
  validateCronField,
  validateCronExpression,
  parseCronField,
  calculateNextRuns,
  calculateNextExecutionTime,
  formatTimeDifference,
  matchesCronExpression,
  // Connection manager
  createConnectionManager,
  getTodayStartSec,
  isTodayAvailable,
  calculateMonthProgress,
  pickArenaTargetId,
  // Log utilities
  createLogManager,
  createLogRing,
  addTaskSaveLog,
  // Task factories
  createTasksHangUp,
  createTasksBottle,
  createTasksTower,
  createTasksItem,
  createTasksDungeon,
  createTasksArena,
  createTasksStore,
  createTasksLegacy,
  createTasksFootball,
  createTasksApex,
  createTasksCampChallengeStrategy,
  createTasksXianMaster,
  createTasksSeasonOutCheer,
  createTasksAnnDaily,
  createTasksAnnBoss,
  createTasksAnnWeek,
  createTasksYoufengLaiyi,
  createTasksYoufengFinish,
  createTasksRedeemCode,
  createTasksWhiteJadePkroom,
  createTasksGoldenfish,
  GOLDENFISH_SHOP_DEFAULTS,
  GOLDENFISH_GROUP_NAME,
  GOLDENFISH_CONSUME_DEFAULTS,
  DEFAULT_GOLDENFISH_EXCLUDE_SERVERS,
  resolveDefaultBlackMarketKeys,
  createTasksAutoRefine,
} from "@/utils/batch";

// 自动洗练：武将字典（155 个）+ 属性/阈值常量（与洗练助手同口径）
import { HERO_DICT } from "@/utils/HeroList.js";
import {
  attrOptions,
  buildHeroOptions,
  DEFAULT_FRAME_DELAY_MS,
} from "@/utils/quenchConstants.js";

// 金鱼收尾（第 1~16 步）：第 16 步的失败清单汇总 + 可下载文本
import { summarizeFinishResults } from "@/utils/goldenfishFinishRun";

// 盐场「赛季淘汰赛助威」（天工投票）：助威面板名单排序口径与游戏客户端对齐
import { selectTopSeasonOutLegions } from "@/utils/seasonOutCheer";

import { merchantConfig, goldItemsConfig } from "@/utils/dreamConstants";

// 月度任务「月末检查」：每月最后一天打开本页时，自动连 roleId 最小的角色判一次
// 月度任务（钓鱼 320 / 竞技场 240）是否完成，未完成强制弹框提醒（2026-11-01 需求）
import {
  evaluateMonthlyProgress,
  extractActivityPayload,
  isLastDayOfMonth,
  pickLowestRoleIdToken,
} from "@/utils/batch/monthEndCheck.js";

// Initialize token store, message service, and task runner
const tokenStore = useTokenStore();
const message = useMessage();
const dialog = useDialog();
const weirdTowerMaxClimb = ref(DEFAULT_WEIRD_TOWER_MAX_CLIMB);

// —— 自动洗练（2026-11-13）：武将 / 目标属性 / 百分比阈值 / 帧间隔 ——
// 口径：白玉 > 40 万才启动；单角色总预算 4000 次（约 40 万白玉），四件装备共享；
// 命中 = attrId 相同且 attrNum >= 玩家设定百分比；账号间顺序执行、不并发。
const autoRefineHeroId = ref(null);
const autoRefineAttrId = ref(null);
const autoRefineAttrValue = ref(null);
const autoRefineFrameDelay = ref(DEFAULT_FRAME_DELAY_MS);
const autoRefineHeroOptions = computed(() => buildHeroOptions(HERO_DICT));

// —— 怪异塔助力：批量日常页的 3 个按钮（关系表见 docs/weird-tower-share-assist-design.md §3） ——
const assistPlan = computed(() => normalizeAssistPlan(weirdTowerAssistPlan.value));
/** 「打开助力界面」弹窗（关掉不销毁内容，执行日志与进行中的状态都保留） */
const showShareAssistModal = ref(false);

/** token → 稳定身份键（serverId:roleId）；缺 serverId/roleId 时返回 null，无法持久化 */
const toAssistKey = (token) =>
  token ? getStableTokenKey(token.serverId, token.roleId) : null;

/** 当前勾选的角色对象（保持勾选顺序） */
const selectedTokenObjects = computed(() =>
  selectedTokens.value
    .map((id) => tokenStore.gameTokens.find((token) => token.id === id))
    .filter(Boolean),
);

/** 把 token 列表转成关系表条目，并统计无法映射的个数 */
const assistRowsOf = (tokens) => {
  const rows = [];
  let missingKey = 0;
  for (const token of tokens) {
    const key = toAssistKey(token);
    if (!key) {
      missingKey += 1;
      continue;
    }
    rows.push({ key, name: token.name || "", server: token.server || "" });
  }
  return { rows, missingKey };
};

/** 1.1 设为接受助力角色（追加，已存在的跳过） */
const markSelectedAsShareReceivers = () => {
  if (selectedTokens.value.length === 0) return;
  const { rows, missingKey } = assistRowsOf(selectedTokenObjects.value);
  const result = upsertReceivers(assistPlan.value, rows);
  writeAssistPlan(result.plan);

  const notes = [`新增 ${result.added.length} 个接受助力角色`];
  if (missingKey > 0) notes.push(`${missingKey} 个角色缺少 serverId/roleId，无法记录`);
  message.success(notes.join("；"));
};

/** 1.2 设置为助力角色池（**直接覆盖**，不是合并） */
const markSelectedAsAssistPool = () => {
  if (selectedTokens.value.length === 0) return;
  const { rows, missingKey } = assistRowsOf(selectedTokenObjects.value);
  const before = assistPlan.value.assistPool.length;
  const next = setAssistPool(assistPlan.value, rows.map((row) => row.key));
  writeAssistPlan(next);

  const notes = [
    `助力角色池已覆盖为 ${next.assistPool.length} 个角色（覆盖前 ${before} 个）`,
  ];
  if (missingKey > 0) notes.push(`${missingKey} 个角色缺少 serverId/roleId，已忽略`);
  message.success(notes.join("；"));
};

/** 1.3 选中当前助力角色池，并检查内容合理性 */
const selectAssistPoolTokens = () => {
  const poolKeys = assistPlan.value.assistPool;
  if (poolKeys.length === 0) {
    message.info("助力角色池还是空的，请先用「设置为助力角色池」");
    return;
  }

  const allTokens = tokenStore.gameTokens || [];
  const poolSet = new Set(poolKeys);

  // 先对「覆盖前的勾选」做差异检查，这才是「该选的是否都选了 / 是否选了不该选的」
  const beforeKeys = selectedTokenObjects.value
    .map((token) => toAssistKey(token))
    .filter(Boolean);
  const diff = diffPoolSelection(poolKeys, beforeKeys);

  // 再把池内角色勾上
  const ids = allTokens
    .filter((token) => poolSet.has(toAssistKey(token)))
    .map((token) => token.id);
  selectedTokens.value = ids;

  const cycleKey = getWeirdTowerCycleKey(new Date());
  const usedInitiators = cycleKey
    ? readCycleRuntime(cycleKey).usedInitiators || []
    : [];
  const usedInPool = poolKeys.filter((key) => usedInitiators.includes(key));
  const missingInList = poolKeys.filter(
    (key) => !allTokens.some((token) => toAssistKey(token) === key),
  );

  const problems = [];
  if (missingInList.length > 0) {
    problems.push(
      `池内 ${missingInList.length} 个角色已不在角色列表（该选但选不到）：${missingInList.join("、")}`,
    );
  }
  if (diff.missing.length > 0) {
    problems.push(
      `覆盖前有 ${diff.missing.length} 个池内角色没被勾选（该选没选）：${diff.missing.join("、")}`,
    );
  }
  if (diff.extra.length > 0) {
    problems.push(
      `覆盖前勾选了 ${diff.extra.length} 个非池内角色（选了不该选的）：${diff.extra.join("、")}`,
    );
  }
  if (usedInPool.length > 0) {
    problems.push(
      `池内 ${usedInPool.length} 个角色本周期已用掉助力机会（12200100）：${usedInPool.join("、")}`,
    );
  }

  if (problems.length === 0) {
    message.success(`已勾选助力角色池的 ${ids.length} 个角色，检查未发现问题`);
    return;
  }

  dialog.warning({
    title: "助力角色池检查",
    content: () =>
      h(
        "div",
        { style: "line-height:1.8" },
        [
          h("div", `已为你勾选池内的 ${ids.length} 个角色。`),
          h(
            "div",
            { style: "margin-top:8px; font-weight:600" },
            `发现 ${problems.length} 项需要留意：`,
          ),
          ...problems.map((text) =>
            h("div", { style: "margin-top:4px" }, `· ${text}`),
          ),
        ],
      ),
    positiveText: "知道了",
  });
};

/**
 * 营地挑战计划确认弹框：规划完成后展示
 * 「我方角色 + 战力 → 攻击目标 + 战力 + 次数」清单，确认后才执行。
 */
const confirmCampPlan = (plan) => {
  const formatPower = (power) => {
    const value = Number(power);
    if (!Number.isFinite(value)) return "未知";
    return value >= 1e8
      ? `${(value / 1e8).toFixed(2)} 亿`
      : `${Math.round(value / 1e4)} 万`;
  };

  const content = () =>
    h("div", { style: "max-height: 46vh; overflow-y: auto;" }, [
      h(
        "div",
        { style: "margin-bottom: 8px; font-weight: 600;" },
        `${plan.title}`,
      ),
      ...plan.members.map((member) =>
        h(
          "div",
          { style: "margin-bottom: 10px; padding: 6px 8px; border-radius: 6px; background: rgba(128,128,128,0.08);" },
          [
            h(
              "div",
              { style: "font-weight: 600;" },
              `角色 ${member.roleName}（战力 ${formatPower(member.power)}）`,
            ),
            ...member.targets.map((target) =>
              h(
                "div",
                { style: "margin: 2px 0 2px 14px; font-size: 13px;" },
                `攻击 ${target.mirror ? "[镜像] " : ""}${target.targetName}（${target.targetRoleId}，战力 ${formatPower(target.targetPower)}）× ${target.count} 次`,
              ),
            ),
          ],
        ),
      ),
      plan.extraSummary
        ? h(
            "div",
            { style: "font-size: 13px; color: var(--n-text-color-disabled, #999);" },
            plan.extraSummary,
          )
        : null,
      h(
        "div",
        { style: "font-size: 13px; color: var(--n-text-color-disabled, #999); margin-top: 6px;" },
        "确认后才会真实发起攻击；取消则跳过该俱乐部的攻击与宠物保底（仍会尝试领取已达成奖励）。",
      ),
    ]);

  return new Promise((resolve) => {
    dialog.warning({
      title: "营地挑战计划确认",
      content,
      positiveText: "执行计划",
      negativeText: "取消",
      closable: false,
      maskClosable: false,
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
      onClose: () => resolve(false),
      onMaskClick: () => resolve(false),
    });
  });
};

// ===== 400340 限流弹窗 =====
const showRateLimitModal = ref(false);
const rateLimitPauseInfo = ref(null); // 本地缓存，供模板渲染
// tokenStore.rateLimitPauseInfo 是唯一数据源，UI 层只 watch 它
watch(
  () => tokenStore.rateLimitPauseInfo,
  (info) => {
    if (info) {
      rateLimitPauseInfo.value = info;
      showRateLimitModal.value = true;
    } else {
      rateLimitPauseInfo.value = null;
      showRateLimitModal.value = false;
    }
  },
  { immediate: true },
);

const handleRateLimitResume = () => {
  // 2026-11-08：现在是「逐个刷 Token + 错峰重建 + 分批唤醒」，要几秒才生效，
  // 别再用「已恢复」让用户以为点完立刻就好。
  void tokenStore.resumeAfterRateLimit();
  message.info("正在逐个刷新 Token 并错峰重连，完成后分批继续（约几秒）");
};

const handleRateLimitAbandon = () => {
  tokenStore.abandonRateLimitRetry();
  message.warning("已放弃本次限流等待，相关命令按失败处理");
};

// 排序配置（从localStorage读取，与TokenImport共享）
const savedSortConfig = localStorage.getItem("tokenSortConfig");
const defaultSortConfig = {
  field: "server",
  direction: "asc",
};
let initialSortConfig = { ...defaultSortConfig };

try {
  const parsedSortConfig = savedSortConfig
    ? JSON.parse(savedSortConfig)
    : null;
  if (parsedSortConfig && typeof parsedSortConfig === "object") {
    initialSortConfig = { ...defaultSortConfig, ...parsedSortConfig };
    if (initialSortConfig.field === "createdAt") {
      initialSortConfig.field = "server";
    }
  }
} catch {
  initialSortConfig = { ...defaultSortConfig };
}

const sortConfig = ref(initialSortConfig);

// 计算属性 - 从gameData中获取塔相关信息
const evoTowerInfo = computed(() => {
  const data = tokenStore.gameData?.evoTowerInfo || null;
  return data;
});

const weirdTowerData = computed(() => {
  return evoTowerInfo.value?.evoTower || null;
});

const currentTowerId = computed(() => {
  return weirdTowerData.value?.towerId || 0;
});

const towerEnergy = computed(() => {
  return weirdTowerData.value?.energy || 0;
});

// 排序后的游戏角色Token列表
const sortedTokens = computed(() => {
  return [...tokenStore.gameTokens].sort((tokenA, tokenB) => {
    let valueA, valueB;

    // 根据排序字段获取比较值
    switch (sortConfig.value.field) {
      case "name":
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
        break;
      case "server":
        return compareTokensByServerAndRole(
          tokenA,
          tokenB,
          sortConfig.value.direction,
        );
      case "createdAt":
        valueA = new Date(tokenA.createdAt || 0).getTime();
        valueB = new Date(tokenB.createdAt || 0).getTime();
        break;
      case "lastUsed":
        valueA = new Date(tokenA.lastUsed || 0).getTime();
        valueB = new Date(tokenB.lastUsed || 0).getTime();
        break;
      default:
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
    }

    // 根据排序方向比较值
    if (valueA < valueB) {
      return sortConfig.value.direction === "asc" ? -1 : 1;
    }
    if (valueA > valueB) {
      return sortConfig.value.direction === "asc" ? 1 : -1;
    }
    return 0;
  });
});

// 切换排序
const toggleSort = (field) => {
  if (sortConfig.value.field === field) {
    // 如果点击的是当前排序字段，则切换排序方向
    sortConfig.value.direction =
      sortConfig.value.direction === "asc" ? "desc" : "asc";
  } else {
    // 如果点击的是新的排序字段，则默认升序
    sortConfig.value.field = field;
    sortConfig.value.direction = "asc";
  }

  // 保存排序设置到localStorage
  localStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));
};

// 获取排序图标
const getSortIcon = (field) => {
  if (sortConfig.value.field !== field) return null;
  return sortConfig.value.direction === "asc" ? "↑" : "↓";
};

const tokens = computed(() => tokenStore.gameTokens);
const ismengjingActivityOpen = computed(() => {
  const day = new Date().getDay();
  return day === 0 || day === 1 || day === 3 || day === 4;
});
const isbaokuActivityOpen = computed(() => {
  const day = new Date().getDay();
  return day != 1 && day != 2;
});
const isarenaActivityOpen = computed(() => {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 22;
});
const getCurrentActivityWeek = computed(() => {
  const now = new Date();
  const start = new Date("2025-12-12T12:00:00"); // 起始时间：黑市周开始
  const weekDuration = 7 * 24 * 60 * 60 * 1000; // 一周毫秒数
  const cycleDuration = 3 * weekDuration; // 三周期毫秒数

  const elapsed = now - start;
  if (elapsed < 0) return null; // 活动开始前

  const cyclePosition = elapsed % cycleDuration;

  if (cyclePosition < weekDuration) {
    return "黑市周";
  } else if (cyclePosition < 2 * weekDuration) {
    return "招募周";
  } else {
    return "宝箱周";
  }
});

const isWeirdTowerActivityOpen = computed(() => {
  if (getCurrentActivityWeek.value !== "黑市周") return false;

  const now = new Date();
  const day = now.getDay();
  const hour = now.getHours();
  // 如果是周五，必须在12点之后
  if (day === 5) {
    return hour >= 12;
  }
  return true;
});

// 获取本月第四个周日的日期
const getFourthSundayOfMonth = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();

  // 当月第一天
  const firstDay = new Date(year, month, 1);
  const dayOfWeek = firstDay.getDay(); // 0-6

  // 计算第一个周日的日期 (1号是周日则为1，否则为 1 + 7 - dayOfWeek)
  let firstSundayDate = 1 + ((7 - dayOfWeek) % 7);

  // 仅针对2026年3月进行特殊处理
  if (year === 2026 && month === 2 && dayOfWeek === 0) {
    firstSundayDate = 8;
  }

  // 第四个周日 = 第一个周日 + 21天
  return new Date(year, month, firstSundayDate + 21);
};

const isWarGuessActivityOpen = computed(() => {
  const now = new Date();

  // 手动修正：2026年3月1日开放
  if (
    now.getFullYear() === 2026 &&
    now.getMonth() === 2 &&
    now.getDate() === 1
  ) {
    const hour = now.getHours();
    const minute = now.getMinutes();
    if (hour < 19 || (hour === 19 && minute <= 55)) return true;
  }

  const fourthSunday = getFourthSundayOfMonth();

  // 检查是否是今天
  if (now.getDate() !== fourthSunday.getDate()) return false;

  // 检查时间 00:00 - 19:55
  const hour = now.getHours();
  const minute = now.getMinutes();
  if (hour > 19 || (hour === 19 && minute > 55)) return false;

  return true;
});

const warGuessActivityTip = computed(() => {
  if (isWarGuessActivityOpen.value) return "";

  const fourthSunday = getFourthSundayOfMonth();
  const month = fourthSunday.getMonth() + 1;
  const date = fourthSunday.getDate();
  return `月赛助威仅在每月第四个周日 (${month}月${date}日) 00:00-19:55 开放`;
});

const selectedTokens = ref([]);
const tokenStatus = ref({}); // { tokenId: 'waiting' | 'running' | 'completed' | 'failed' }
const isRunning = ref(false);
const shouldStop = ref(false);
const campChallengeMode = ref("strategy");
const campChallengeModeOptions = [
  { label: "智能规划战斗", value: "strategy" },
  { label: "简版：宠物3次+领奖", value: "simple" },
  { label: "只领取营地奖励", value: "claim" },
  { label: "测试：读对方30战力", value: "diagnose" },
];
const campChallengeModeLabel = computed(
  () =>
    campChallengeModeOptions.find(
      (option) => option.value === campChallengeMode.value,
    )?.label || "智能规划战斗",
);
const xianMasterDetectionMode = ref("excludeExisting");
const xianMasterDetectionOptions = [
  { label: "忽略已添加角色的咸主", value: "excludeExisting" },
  { label: "包含已添加角色，检测全部咸主", value: "includeExisting" },
];
const onXianMasterDetectionModeChange = (value) => {
  xianMasterDetectionMode.value = value;
  return detectXianMasters(value === "includeExisting");
};
const onCampChallengeModeChange = async (value) => {
  campChallengeMode.value = value;
  if (value === "claim") {
    await batchCampClaimTasks();
  } else if (value === "simple") {
    // 简版与智能规划并列：不做虚拟评估，直接攻击宠物 3 次后领奖。
    await batchCampChallengePet();
  } else if (value === "diagnose") {
    // 测试模式：只读取当天对手 30 个位置的全部战力，不攻击、不领奖。
    await batchCampDiagnose();
  } else {
    await batchCampChallenge();
  }
};

// =====================
// Token分组管理状态
// =====================
const showGroupManageModal = ref(false);
const showGroupSelectModal = ref(false);
const selectedGroups = ref([]); // 选中的分组ID列表
const newGroupName = ref("");
const newGroupColor = ref("#1677ff");
const newGroupSelectedTokens = ref([]); // 新建分组时选中的Token ID列表
const editingGroupId = ref(null);
const editingGroupName = ref("");
const editingGroupColor = ref("");
const taskScheduleSelectedGroupIds = ref([]); // 定时任务中通过分组按钮选中的分组ID列表
const groupColors = [
  "#1677ff", // 蓝色
  "#52c41a", // 绿色
  "#faad14", // 橙色
  "#f5222d", // 红色
  "#722ed1", // 紫色
  "#13c2c2", // 青色
  "#eb2f96", // 粉色
  "#fa8c16", // 赤红色
];

// ======================
// War Guess Feature
// ======================
const showWarGuessModal = ref(false);
const warGuessList = ref([]);
const warGuessLoading = ref(false);
const warGuessCoin = ref(20);
const selectedWarGuessLegionId = ref(null);
const currentGuessCount = ref(0);

const formatPower = (power) => {
  if (!power) return "0";
  if (power >= 100000000) {
    return (power / 100000000).toFixed(2) + "亿";
  }
  if (power >= 10000) {
    return (power / 10000).toFixed(2) + "万";
  }
  return power.toString();
};

const warGuessColumns = [
  {
    type: "selection",
    multiple: false,
  },
  { title: "ID", key: "id", width: 100 },
  {
    title: "头像",
    key: "logo",
    render(row) {
      return h("img", {
        src: row.logo,
        style: { width: "30px", height: "30px", borderRadius: "50%" },
      });
    },
    width: 60,
  },
  { title: "区服", key: "serverId", width: 80 },
  { title: "俱乐部", key: "name", width: 120 },
  {
    title: "战力",
    key: "power",
    render(row) {
      return formatPower(row.power);
    },
    width: 100,
  },
  { title: "红淬", key: "quenchNum" },
  { title: "已助威", key: "guessNum" },
  {
    title: "总热度",
    key: "totalNum",
    render(row) {
      return formatPower(row.totalNum || 0);
    },
    width: 100,
  },
];

const warGuessRowProps = (row) => {
  return {
    style: "cursor: pointer",
    onClick: () => {
      selectedWarGuessLegionId.value = row.id;
    },
  };
};

const openWarGuessModal = () => {
  showWarGuessModal.value = true;
  // Reset selection
  selectedWarGuessLegionId.value = null;
  warGuessList.value = [];

  // Auto fetch if tokens selected
  if (selectedTokens.value.length > 0) {
    fetchWarGuessRank();
  }
};

const fetchWarGuessRank = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择一个账号用于获取月赛助威数据");
    return;
  }

  const tokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === tokenId);

  warGuessLoading.value = true;
  try {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在使用 ${token.name} 获取月赛助威数据...`,
      type: "info",
    });

    // Ensure connection
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status !== "connected") {
      tokenStore.createWebSocketConnection(tokenId, token.token, token.wsUrl);
      await new Promise((r) => setTimeout(r, 2000)); // Wait for connection
    }

    // Fetch rank
    const res = await tokenStore.sendMessageWithPromise(
      tokenId,
      "warguess_getrank",
      { bfId: "" },
      5000,
    );

    if (res && res.list) {
      let list = [];
      if (Array.isArray(res.list)) {
        list = res.list;
      } else {
        list = Object.values(res.list);
      }

      // Sort by totalNum desc
      warGuessList.value = list
        .sort((a, b) => (b.totalNum || 0) - (a.totalNum || 0))
        .slice(0, 20);
    } else {
      message.warning("获取月赛助威数据为空");
    }
  } catch (error) {
    console.error("Fetch rank error:", error);
    message.error("获取月赛助威数据失败: " + error.message);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `获取月赛助威数据失败: ${error.message}`,
      type: "error",
    });
  } finally {
    warGuessLoading.value = false;
  }
};

const handleWarGuessCheer = async () => {
  if (!selectedWarGuessLegionId.value) {
    message.warning("请先选择一个俱乐部");
    return;
  }
  // Close modal
  showWarGuessModal.value = false;
  // Call the batch function
  await batchWarGuessCheer(selectedWarGuessLegionId.value, warGuessCoin.value);
};

// ======================
// 赛季淘汰赛助威（天工投票）
// 协议：saltroad_getseasonoutrank / saltroad_outcheer
// 证据：local-data/tiangong_vote/vote.jsonl（2026-10-15，逐字节复现通过）
// ======================
const showSeasonOutCheerModal = ref(false);
const seasonOutCheerList = ref([]);
const seasonOutCheerLoading = ref(false);
const selectedSeasonOutCheerLegionId = ref(null);

const seasonOutCheerColumns = [
  {
    type: "selection",
    multiple: false,
  },
  { title: "俱乐部ID", key: "id", width: 110 },
  {
    title: "头像",
    key: "logo",
    render(row) {
      return h("img", {
        src: row.logo,
        style: { width: "30px", height: "30px", borderRadius: "50%" },
      });
    },
    width: 60,
  },
  { title: "区服", key: "serverId", width: 90 },
  { title: "俱乐部", key: "name", width: 140 },
  {
    title: "战力",
    key: "power",
    render(row) {
      return formatPower(row.power);
    },
    width: 110,
  },
  { title: "红淬", key: "redQuench", width: 80 },
  {
    title: "淘汰赛战绩",
    key: "sOWinCnt",
    render(row) {
      return `${row.sOWinCnt || 0}胜 ${row.sOLoseCnt || 0}负`;
    },
    width: 110,
  },
  { title: "淘汰赛积分", key: "sOSumScore", width: 110 },
  { title: "赛季总积分", key: "sRTotalScore", width: 110 },
];

const seasonOutCheerRowProps = (row) => {
  return {
    style: "cursor: pointer",
    onClick: () => {
      selectedSeasonOutCheerLegionId.value = row.id;
    },
  };
};

const openSeasonOutCheerModal = () => {
  showSeasonOutCheerModal.value = true;
  selectedSeasonOutCheerLegionId.value = null;
  seasonOutCheerList.value = [];
  if (selectedTokens.value.length > 0) {
    fetchSeasonOutCheerRank();
  }
};

const fetchSeasonOutCheerRank = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择一个账号用于获取淘汰赛助威名单");
    return;
  }

  const tokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === tokenId);

  seasonOutCheerLoading.value = true;
  try {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在使用 ${token.name} 获取赛季淘汰赛助威名单...`,
      type: "info",
    });

    // Ensure connection（与月赛助威弹窗同款做法）
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status !== "connected") {
      tokenStore.createWebSocketConnection(tokenId, token.token, token.wsUrl);
      await new Promise((r) => setTimeout(r, 2000));
    }

    const res = await tokenStore.sendMessageWithPromise(
      tokenId,
      "saltroad_getseasonoutrank",
      {},
      8000,
    );

    if (Array.isArray(res?.legionList) && res.legionList.length > 0) {
      // 排序口径与游戏客户端一致：sOWinCnt 降序、同胜场保持原序、取前 64
      seasonOutCheerList.value = selectTopSeasonOutLegions(res.legionList);
      if (res.legionList.length > seasonOutCheerList.value.length) {
        message.success(
          `共 ${res.legionList.length} 家俱乐部，已按胜场取前 ${seasonOutCheerList.value.length} 家`,
        );
      }
    } else {
      seasonOutCheerList.value = [];
      message.warning("当前不在淘汰赛助威开放时间（服务端返回空名单）");
    }
  } catch (error) {
    console.error("Fetch season out rank error:", error);
    message.error("获取淘汰赛助威名单失败: " + error.message);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `获取淘汰赛助威名单失败: ${error.message}`,
      type: "error",
    });
  } finally {
    seasonOutCheerLoading.value = false;
  }
};

const handleSeasonOutCheer = async () => {
  if (!selectedSeasonOutCheerLegionId.value) {
    message.warning("请先选择一家俱乐部");
    return;
  }
  showSeasonOutCheerModal.value = false;
  await batchSeasonOutCheer(selectedSeasonOutCheerLegionId.value);
};

// Settings Modal State
const showSettingsModal = ref(false);
const currentSettingsTokenId = ref(null);
const currentSettingsTokenName = ref("");
const currentSettings = reactive({
  towerFormation: "current",
  bossFormation: 1,
  bossTimes: 2,
  skinChallengeTargets: [...defaultSkinChallengeTargets],
  claimBottle: true,
  payRecruit: true,
  openBox: true,
  arenaEnable: true,
  claimHangUp: true,
  claimEmail: true,
  blackMarketPurchase: true,
});

// Task Template State
const showTaskTemplateModal = ref(false);
const showApplyTemplateModal = ref(false);
const showTemplateManagerModal = ref(false);
const showAccountTemplateModal = ref(false);
const taskTemplates = ref([]);
const selectedTemplateId = ref(null);
const selectedTokensForApply = ref([]);
const templateAssignmentVersion = ref(0);
const DEFAULT_TEMPLATE_ID = "__default__";
const currentTemplateName = ref("");
const currentTemplateId = ref(null); // 用于编辑现有模板
const currentTemplate = reactive({
  towerFormation: "current",
  bossFormation: 1,
  bossTimes: 2,
  skinChallengeTargets: [...defaultSkinChallengeTargets],
  claimBottle: true,
  payRecruit: true,
  openBox: true,
  arenaEnable: true,
  claimHangUp: true,
  claimEmail: true,
  blackMarketPurchase: true,
});

// Flexible templates intentionally use separate storage and do not alter legacy templates.
const showFlexibleTemplateManagerModal = ref(false);
const showFlexibleTemplateEditorModal = ref(false);
const flexibleTemplates = ref([]);
const selectedFlexibleTemplateId = ref(null);
const editingFlexibleTemplateId = ref(null);
const flexibleTemplateName = ref("");
const flexibleTemplateTasks = ref([]);
const flexibleTemplateSettings = reactive({
  ...defaultFlexibleTemplateSettings,
  skinChallengeTargets: [
    ...defaultFlexibleTemplateSettings.skinChallengeTargets,
  ],
});

const flexibleTemplateOptions = computed(() =>
  flexibleTemplates.value.map((template) => ({
    label: `${template.name}（${getFlexibleTemplateTaskCount(template)} 项）`,
    value: template.id,
  })),
);

const selectedFlexibleTemplate = computed(() =>
  flexibleTemplates.value.find(
    (template) => template.id === selectedFlexibleTemplateId.value,
  ),
);

const saveFlexibleTemplates = () => {
  localStorage.setItem(
    FLEXIBLE_TEMPLATE_STORAGE_KEY,
    JSON.stringify(flexibleTemplates.value),
  );
};

const loadFlexibleTemplates = () => {
  const templates = parseFlexibleTemplates(
    localStorage.getItem(FLEXIBLE_TEMPLATE_STORAGE_KEY),
  );
  flexibleTemplates.value = templates;

  if (
    !templates.some(
      (template) => template.id === selectedFlexibleTemplateId.value,
    )
  ) {
    selectedFlexibleTemplateId.value = templates[0]?.id || null;
  }

  return templates;
};

const resetFlexibleTemplateForm = () => {
  editingFlexibleTemplateId.value = null;
  flexibleTemplateName.value = "";
  flexibleTemplateTasks.value = [];
  Object.assign(flexibleTemplateSettings, defaultFlexibleTemplateSettings);
};

const openFlexibleTemplateManager = () => {
  loadFlexibleTemplates();
  showFlexibleTemplateManagerModal.value = true;
};

const openNewFlexibleTemplate = () => {
  resetFlexibleTemplateForm();
  showFlexibleTemplateEditorModal.value = true;
};

const openEditFlexibleTemplate = (template) => {
  const normalized = normalizeFlexibleTemplate(template);
  if (!normalized) return;

  editingFlexibleTemplateId.value = normalized.id;
  flexibleTemplateName.value = normalized.name;
  flexibleTemplateTasks.value = [...normalized.selectedTasks];
  Object.assign(flexibleTemplateSettings, normalized.settings);
  // 竞技场阵容已统一到批量设置，旧模板数据中的残留字段不再保存
  delete flexibleTemplateSettings.arenaFormation;
  showFlexibleTemplateEditorModal.value = true;
};

const selectAllFlexibleTasks = () => {
  flexibleTemplateTasks.value = flexibleTaskGroups.flatMap((group) =>
    group.tasks.map((task) => task.value),
  );
};

const clearFlexibleTasks = () => {
  flexibleTemplateTasks.value = [];
};

const saveFlexibleTemplate = () => {
  const name = flexibleTemplateName.value.trim();
  if (!name) {
    message.error("请输入模板名称");
    return;
  }
  if (flexibleTemplateTasks.value.length === 0) {
    message.error("请至少选择一个任务");
    return;
  }
  if (
    flexibleTemplateTasks.value.includes("batchLegacyGiftSendEnhanced") &&
    !flexibleTemplateSettings.legacyRecipientId
  ) {
    message.error("请填写功法残卷接收者ID");
    return;
  }
  if (
    flexibleTemplateTasks.value.includes("batchWarGuessCheer") &&
    !flexibleTemplateSettings.warGuessLegionId
  ) {
    message.error("请填写月赛助威俱乐部ID");
    return;
  }
  if (
    flexibleTemplateTasks.value.includes("batchSeasonOutCheer") &&
    !flexibleTemplateSettings.seasonOutCheerLegionId
  ) {
    message.error("请填写淘汰赛助威俱乐部ID");
    return;
  }
  if (
    flexibleTemplateTasks.value.includes("activityBuyBlackMarketWeek") &&
    !(
      Array.isArray(flexibleTemplateSettings.blackMarketGoodsKeys) &&
      flexibleTemplateSettings.blackMarketGoodsKeys.length > 0
    )
  ) {
    message.error("请在模板参数中勾选黑市周商品清单（不会默认全买）");
    return;
  }

  const now = new Date().toISOString();
  const existingTemplate = flexibleTemplates.value.find(
    (template) => template.id === editingFlexibleTemplateId.value,
  );
  const normalized = normalizeFlexibleTemplate({
    ...existingTemplate,
    id: existingTemplate?.id || `flexible-${Date.now()}`,
    name,
    selectedTasks: flexibleTemplateTasks.value,
    settings: { ...flexibleTemplateSettings },
    createdAt: existingTemplate?.createdAt || now,
    updatedAt: existingTemplate ? now : undefined,
  });

  if (existingTemplate) {
    const index = flexibleTemplates.value.findIndex(
      (template) => template.id === existingTemplate.id,
    );
    flexibleTemplates.value.splice(index, 1, normalized);
  } else {
    flexibleTemplates.value.push(normalized);
  }

  saveFlexibleTemplates();
  selectedFlexibleTemplateId.value = normalized.id;
  showFlexibleTemplateEditorModal.value = false;
  message.success(`已保存自由模板“${normalized.name}”`);
  resetFlexibleTemplateForm();
};

const deleteFlexibleTemplate = (templateId) => {
  if (!confirm("确定要删除这个自由模板吗？")) return;

  flexibleTemplates.value = flexibleTemplates.value.filter(
    (template) => template.id !== templateId,
  );
  saveFlexibleTemplates();
  if (selectedFlexibleTemplateId.value === templateId) {
    selectedFlexibleTemplateId.value = flexibleTemplates.value[0]?.id || null;
  }
  message.success("自由模板已删除");
};

const templateColorPalette = [
  "#c92a2a",
  "#d9480f",
  "#a86100",
  "#2b8a3e",
  "#087f5b",
  "#0b7285",
  "#1864ab",
  "#364fc7",
  "#6741d9",
  "#862e9c",
  "#a61e4d",
  "#495057",
];

// Account Template References
const accountTemplateReferences = ref([]);
const filteredAccountTemplates = ref([]);
const selectedTemplateForFilter = ref(null);

// Computed for Apply Template
const isAllSelectedForApply = computed(() => {
  return (
    selectedTokensForApply.value.length === sortedTokens.value.length &&
    sortedTokens.value.length > 0
  );
});

const isIndeterminateForApply = computed(() => {
  return (
    selectedTokensForApply.value.length > 0 &&
    selectedTokensForApply.value.length < sortedTokens.value.length
  );
});

// Computed for Template Manager
const filteredTaskTemplates = computed(() => {
  return taskTemplates.value;
});

const taskTemplateOptions = computed(() => {
  return [
    {
      label: "默认模板（未应用模板）",
      value: DEFAULT_TEMPLATE_ID,
      color: "#6b7280",
    },
    ...taskTemplates.value.map((template) => ({
      label: template.name,
      value: template.id,
      color: template.color,
    })),
  ];
});

const renderTemplateOption = (option) => {
  const color = option.color || "#6b7280";
  return h(
    "div",
    {
      style: "display: flex; align-items: center; gap: 8px",
    },
    [
      h("span", {
        style: {
          width: "10px",
          height: "10px",
          borderRadius: "50%",
          backgroundColor: color,
          flexShrink: 0,
        },
      }),
      h("span", option.label),
    ],
  );
};

const getTokenTemplateId = (tokenId) => {
  void templateAssignmentVersion.value;
  const settingsStr = localStorage.getItem(`daily-settings:${tokenId}`);
  if (!settingsStr) return null;

  try {
    return JSON.parse(settingsStr)?.templateId || null;
  } catch {
    return null;
  }
};

const getTokenTemplate = (tokenId) => {
  const templateId = getTokenTemplateId(tokenId);
  if (!templateId) return null;

  return taskTemplates.value.find(
    (item) => String(item.id) === String(templateId),
  );
};

const getTokenTemplateName = (tokenId) => {
  const templateId = getTokenTemplateId(tokenId);
  if (!templateId) return "未应用模板";

  return getTokenTemplate(tokenId)?.name || "模板已删除";
};

const getTemplateTagColor = (color) => {
  const tagColor = color || "#6b7280";
  return {
    color: tagColor,
    borderColor: tagColor,
    textColor: "#ffffff",
  };
};

const getTokenTemplateTagColor = (tokenId) => {
  return getTemplateTagColor(getTokenTemplate(tokenId)?.color);
};

const getRandomTemplateColor = (usedColors) => {
  const availableColors = templateColorPalette.filter(
    (color) => !usedColors.has(color),
  );
  const colors =
    availableColors.length > 0 ? availableColors : templateColorPalette;
  return colors[Math.floor(Math.random() * colors.length)];
};

const ensureTemplateColors = (templates) => {
  const usedColors = new Set();
  let changed = false;
  const coloredTemplates = templates.map((template) => {
    let color = template.color;
    if (!color || usedColors.has(color)) {
      color = getRandomTemplateColor(usedColors);
    }

    usedColors.add(color);
    if (template.color === color) return template;

    changed = true;
    return { ...template, color };
  });

  if (changed) {
    localStorage.setItem("task-templates", JSON.stringify(coloredTemplates));
  }
  return coloredTemplates;
};

const saveTemplateToTokens = (template, tokenIds) => {
  tokenIds.forEach((tokenId) => {
    localStorage.setItem(
      `daily-settings:${tokenId}`,
      JSON.stringify({
        ...template.settings,
        templateId: template.id,
      }),
    );
  });
  templateAssignmentVersion.value++;
};

const resetTokensToDefault = (tokenIds) => {
  tokenIds.forEach((tokenId) => {
    localStorage.removeItem(`daily-settings:${tokenId}`);
  });
  templateAssignmentVersion.value++;
};

const applyTemplateToToken = (tokenId, templateId) => {
  const templates = loadTaskTemplates();
  const token = tokens.value.find((item) => item.id === tokenId);

  if (String(templateId) === DEFAULT_TEMPLATE_ID) {
    resetTokensToDefault([tokenId]);
    message.success(`已将 ${token?.name || tokenId} 恢复为默认模板`);
    return;
  }

  const template = templates.find(
    (item) => String(item.id) === String(templateId),
  );
  if (!template) {
    message.error("模板不存在");
    return;
  }

  saveTemplateToTokens(template, [tokenId]);
  message.success(`已将模板“${template.name}”应用到 ${token?.name || tokenId}`);
};

// Helper Modal State
const showHelperModal = ref(false);
const helperType = ref("box"); // 'box' | 'fish' | 'recruit'
const helperSettings = reactive({
  boxType: 2001,
  fishType: 1,
  count: 100,
  targetPoints: 1000,
});

const helperModalTitle = computed(() => {
  const titles = {
    box: "批量开宝箱",
    fish: "批量钓鱼",
    recruit: "批量招募",
    pointsBox: "按积分开箱",
  };
  return titles[helperType.value] || "批量助手";
});

// Batch Settings State
const showBatchSettingsModal = ref(false);
const showBatchResultModal = ref(false);
const showXianMasterResultModal = ref(false);
const batchResult = reactive({
  completedCount: 0,
  totalCount: 0,
  failedTokenIds: [],
});
const xianMasterResult = reactive({
  detected: 0,
  detectedRoles: [],
  ignored: 0,
  withoutBoss: 0,
  failed: 0,
});
const failedBatchTokens = computed(() =>
  batchResult.failedTokenIds.map((tokenId) => {
    const token = tokens.value.find((item) => item.id === tokenId);
    return { id: tokenId, name: token?.name || tokenId };
  }),
);

const defaultDreamPurchaseList = [];
for (const merchantId in goldItemsConfig) {
  goldItemsConfig[merchantId].forEach((index) => {
    defaultDreamPurchaseList.push(`${merchantId}-${index}`);
  });
}

const batchSettings = reactive({
  dreamPurchaseList: defaultDreamPurchaseList,
  boxCount: 100,
  fishCount: 100,
  recruitCount: 100,
  defaultBoxType: 2001,
  defaultFishType: 1,
  targetBoxPoints: 1000,
  receiverId: "",
  password: "",
  tokenListColumns: 2,
  // 延迟配置（毫秒）
  // 2026-09-28 master 口径：发送间隔压到最低（命令本身是「发→await 响应」串行，0 = 纯 RTT 速度），
  // 触发限流就交给 tokenStore 统一弹窗（每 5 秒自动重试、冷却过后自愈），不靠延迟来避限流。
  commandDelay: 0, // 命令间延迟
  taskDelay: 0, // 任务间延迟
  actionDelay: 0, // 一般操作延迟（开箱、钓鱼、招募等，热路径）
  battleDelay: 0, // 战斗延迟（宝库、竞技场等）
  longDelay: 3000, // 长延迟（功法赠送等，功能性等待，勿降）
  // 其他配置
  maxActive: 2,
  connectionTimeout: 10000,
  reconnectDelay: 1000,
  maxLogEntries: 1000,
  // 页面刷新配置
  enableRefresh: false,
  refreshInterval: 360, // 分钟
  smartArenaMode: "lowestPower",
  // 竞技场阵容：统一在此配置（旧任务模板/自由模板不再各自保存）
  arenaFormation: "current",
});

// Load batch settings from localStorage
// 2026-09-28 提速迁移：旧默认延迟（命令/任务 500、操作 300、战斗 500）存在存档里时，
// 无法与「用户手动设成这个值」区分，一律视为「没动过」丢弃 → 让新默认 0 真正生效。
// 注意：若你确实想保留 500/300，请在界面里重新改一次（改后即不再等于旧默认值，迁移不再命中）。
const LEGACY_DELAY_DEFAULTS = {
  commandDelay: 500,
  taskDelay: 500,
  actionDelay: 300,
  battleDelay: 500,
};

// 限流重试间隔（秒，master 2026-11-09 口径）：默认 20s（原 60s 停顿太长）。
// 面板可实时调 5~600；太短（5~10s）会在服务端 IP 冷却没过时反复打无效帧，
// 也可能把「切 IP 中的瞬断」误判成连接失败，往下试时看日志是否一次重试就成功。
// 独立 localStorage 键 rateLimitRetrySec，helperTaskRunner.getRateLimitRetryMs()
// 全局读取；帧级重试与 IP 闸门冷却共用此值。
const rateLimitRetrySec = ref(Math.round(getRateLimitRetryMs() / 1000));
const saveRateLimitRetrySec = (value) => {
  const sec = Math.min(600, Math.max(5, Math.trunc(Number(value) || 20)));
  rateLimitRetrySec.value = sec;
  try {
    localStorage.setItem("rateLimitRetrySec", String(sec));
  } catch (error) {
    console.error("Failed to save rate limit retry interval:", error);
  }
};

// 登录错峰间隔（2026-11-09）：IP 级闸门开闸后，相邻两个账号放行的最小间隔。
// 默认 400ms；实机若仍撞 200350 就往大调。改完立即生效，无需刷新。
const loginStaggerMs = ref(ipRateLimitGate.getState().staggerMs);
const saveLoginStaggerMs = (value) => {
  const ms = ipRateLimitGate.setStaggerMs(value);
  loginStaggerMs.value = ms;
  try {
    localStorage.setItem("ipGateLoginStaggerMs", String(ms));
  } catch (error) {
    console.error("Failed to save login stagger interval:", error);
  }
};

const loadBatchSettings = () => {
  try {
    const saved = localStorage.getItem("batchSettings");
    if (saved) {
      const parsed = JSON.parse(saved);
      for (const key of Object.keys(LEGACY_DELAY_DEFAULTS)) {
        if (parsed[key] === LEGACY_DELAY_DEFAULTS[key]) delete parsed[key];
      }
      Object.assign(batchSettings, parsed);
    }
  } catch (error) {
    console.error("Failed to load batch settings:", error);
  }
};

// Save batch settings to localStorage
const saveBatchSettings = () => {
  try {
    localStorage.setItem("batchSettings", JSON.stringify(batchSettings));
    message.success("定时批量任务设置已保存");
    showBatchSettingsModal.value = false;
  } catch (error) {
    console.error("Failed to save batch settings:", error);
    message.error("保存设置失败");
  }
};

// Open batch settings modal
const openBatchSettings = () => {
  loadBatchSettings();
  showBatchSettingsModal.value = true;
};

// Load settings on component mount
loadBatchSettings();

// ======================
// Legacy Gift Feature
// ======================

// Legacy Gift Modal State
const showLegacyGiftModal = ref(false);
const recipientIdInput = ref("");
const recipientIdError = ref("");
const recipientInfo = ref(null);
const isQueryingRecipient = ref(false);
const giftQuantity = ref(10);
const securityPassword = ref(""); // 安全密码
// 头像加载状态
const isAvatarLoading = ref(false);
const avatarLoadError = ref(false);

// ======================
// Scheduled Tasks Feature
// ======================

// Scheduled Tasks State Management
const scheduledTasks = ref([]); // List of all scheduled tasks
const showTaskModal = ref(false); // Control the visibility of the add/edit task modal
const showTasksModal = ref(false); // Control the visibility of the tasks list modal
const editingTask = ref(null); // Currently editing task
const taskForm = reactive({
  name: "", // Task name
  runType: "daily", // 'daily' or 'cron'
  runTime: null, // Daily run time (HH:mm format)
  cronExpression: "", // Cron expression for complex scheduling
  selectedTokens: [], // Selected token IDs
  selectedTasks: [], // Selected task function names
  enabled: true, // Whether the task is enabled
});

// 任务分组定义
const taskGroupDefinitions = [
  {
    name: "daily",
    label: "日常",
    tasks: [
      "startBatch",
      "claimHangUpRewards",
      "batchAddHangUpTime",
      "resetBottles",
      "batchlingguanzi",
      "batchclubsign",
      "detectXianMasters",
      "batchStudy",
      "batcharenafight",
      "store_purchase",
      "collection_claimfreereward",
      "batchGenieSweep",
    ],
  },
  {
    name: "dungeon",
    label: "副本",
    tasks: [
      "climbTower",
      "batchmengjing",
      "skinChallenge",
      "batchClaimPeachTasks",
      "batchBuyDreamItems",
    ],
  },
  { name: "baoku", label: "宝库", tasks: ["batchbaoku13", "batchbaoku45"] },
  {
    name: "weirdTower",
    label: "怪异塔",
    tasks: [
      "climbWeirdTower",
      "batchUseItems",
      "batchMergeItems",
      "batchSmartItemHandling",
      "batchClaimFreeEnergy",
    ],
  },
  {
    name: "resource",
    label: "资源",
    tasks: [
      "claimMondayWhiteJade",
      "appointPkRoomForGoldBrick",
      "batchOpenBox",
      "batchSmartOpenBox",
      "batchOpenBoxByPoints",
      "batchClaimBoxPointReward",
      "batchFish",
      "batchRecruit",
      "legion_storebuygoods",
    ],
  },
  {
    name: "legacy",
    label: "功法",
    tasks: [
      "batchLegacyStartHangUp",
      "batchLegacyClaim",
      "batchLegacyGiftSendEnhanced",
    ],
  },
  {
    name: "monthly",
    label: "月度",
    tasks: [
      "batchTopUpFish",
      "batchTopUpArena",
      "batchSmartTopUpFish",
      "batchSmartTopUpArena",
    ],
  },
  {
    name: "goldenfish",
    label: "金鱼",
    tasks: [
      "goldenfishUseItem",
      "goldenfishRecruit",
      "goldenfishBoxes",
      "goldenfishFish",
    ],
  },
];

// 计算属性，根据 taskGroupDefinitions 将 availableTasks 分组
const groupedAvailableTasks = computed(() => {
  const groups = {};
  taskGroupDefinitions.forEach((group) => {
    groups[group.name] = availableTasks.filter((task) =>
      group.tasks.includes(task.value),
    );
  });

  // 处理未分组的任务
  const groupedTaskValues = taskGroupDefinitions.flatMap((g) => g.tasks);
  const otherTasks = availableTasks.filter(
    (task) => !groupedTaskValues.includes(task.value),
  );
  if (otherTasks.length > 0) {
    groups["other"] = otherTasks;
  }

  return groups;
});

// Cron表达式解析相关变量
const cronValidation = ref({ valid: true, message: "" });
const cronNextRuns = ref([]);

// 注: availableTasks, taskColumns 已从 @/utils/batch 导入

// ======================
// Scheduled Tasks Storage
// ======================

// Track executing tasks for UI loading state
const executingTaskIds = ref([]);

// Manual execute task
const manualExecuteTask = async (task) => {
  if (executingTaskIds.value.includes(task.id)) return;

  // Reset stop flag if not running, to allow manual execution
  if (!isRunning.value && shouldStop.value) {
    shouldStop.value = false;
  }

  executingTaskIds.value.push(task.id);
  try {
    message.info(`开始执行任务: ${task.name}`);
    await executeScheduledTask(task);
    message.success(`任务 ${task.name} 执行完成`);
  } catch (e) {
    console.error(`执行任务 ${task.name} 失败:`, e);
    message.error(`任务 ${task.name} 执行失败`);
  } finally {
    executingTaskIds.value = executingTaskIds.value.filter(
      (id) => id !== task.id,
    );
  }
};

// Load scheduled tasks from localStorage
const loadScheduledTasks = () => {
  try {
    const saved = localStorage.getItem("scheduledTasks");

    if (saved) {
      const parsed = JSON.parse(saved);

      // Ensure we have an array
      scheduledTasks.value = Array.isArray(parsed) ? parsed : [];
    } else {
      scheduledTasks.value = [];
    }
  } catch (error) {
    console.error("Failed to load scheduled tasks:", error);
    scheduledTasks.value = [];
  }
};

// Save scheduled tasks to localStorage
const saveScheduledTasks = () => {
  try {
    const dataToSave = JSON.stringify(scheduledTasks.value);

    localStorage.setItem("scheduledTasks", dataToSave);
    // Verify save was successful
    const saved = localStorage.getItem("scheduledTasks");
  } catch (error) {
    console.error("Failed to save scheduled tasks:", error);
  }
};

// Open task modal for adding new task
const openTaskModal = () => {
  editingTask.value = null;
  Object.assign(taskForm, {
    name: "",
    runType: "daily",
    runTime: undefined,
    cronExpression: "",
    selectedTokens: [],
    selectedTasks: [],
    enabled: true,
  });
  taskScheduleSelectedGroupIds.value = [];
  showTaskModal.value = true;
};

// Edit existing task
const editTask = (task) => {
  editingTask.value = task;
  const taskData = { ...task };
  if (
    task.runType === "daily" &&
    task.runTime &&
    typeof task.runTime === "string"
  ) {
    const [hours, minutes] = task.runTime.split(":").map(Number);
    const now = new Date();
    taskData.runTime = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hours,
      minutes,
    );
  }
  Object.assign(taskForm, taskData);
  taskScheduleSelectedGroupIds.value = [];
  showTaskModal.value = true;
};

// 注: validateCronExpression 已从 @/utils/batch 导入

// Parse cron expression and calculate next execution times
const parseCronExpression = (expression) => {
  // Validate the expression first
  const validation = validateCronExpression(expression);
  cronValidation.value = validation;

  if (!validation.valid) {
    cronNextRuns.value = [];
    return;
  }

  // Parse the expression and calculate next runs
  const cronParts = expression.split(" ").filter(Boolean);
  const [minuteField, hourField, dayOfMonthField, monthField, dayOfWeekField] =
    cronParts;

  // Calculate next 5 execution times
  const nextRuns = calculateNextRuns(
    minuteField,
    hourField,
    dayOfMonthField,
    monthField,
    dayOfWeekField,
    5,
  );
  cronNextRuns.value = nextRuns;
};

// 注: calculateNextRuns 已从 @/utils/batch 导入

// Save task (create or update)
const saveTask = () => {
  if (!taskForm.name) {
    message.warning("请输入任务名称");
    return;
  }

  if (taskForm.runType === "daily" && !taskForm.runTime) {
    message.warning("请选择运行时间");
    return;
  }

  if (taskForm.runType === "cron") {
    if (!taskForm.cronExpression) {
      message.warning("请输入Cron表达式");
      return;
    }

    // Validate cron expression
    const validation = validateCronExpression(taskForm.cronExpression);
    if (!validation.valid) {
      message.warning(validation.message);
      return;
    }
  }

  if (taskForm.selectedTokens.length === 0) {
    message.warning("请选择至少一个账号");
    return;
  }

  if (taskForm.selectedTasks.length === 0) {
    message.warning("请选择至少一个任务");
    return;
  }

  // Format runTime as string for storage
  let formattedRunTime = null;
  if (taskForm.runType === "daily" && taskForm.runTime) {
    const time = new Date(taskForm.runTime);
    formattedRunTime = time.toLocaleTimeString("zh-CN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const taskData = {
    id: editingTask.value?.id || "task_" + Date.now(),
    name: taskForm.name,
    runType: taskForm.runType,
    runTime: formattedRunTime,
    cronExpression: taskForm.runType === "cron" ? taskForm.cronExpression : "",
    selectedTokens: [...taskForm.selectedTokens],
    selectedTasks: [...taskForm.selectedTasks],
    enabled: taskForm.enabled,
  };

  let isNew = !editingTask.value;

  if (editingTask.value) {
    // Update existing task
    const index = scheduledTasks.value.findIndex(
      (t) => t.id === editingTask.value.id,
    );
    if (index !== -1) {
      scheduledTasks.value[index] = taskData;
    }
  } else {
    // Add new task
    scheduledTasks.value.push(taskData);
  }

  saveScheduledTasks();

  // Add log entry for task save
  addTaskSaveLog(taskData, isNew, addLog);

  showTaskModal.value = false;
  message.success("定时任务已保存");
};

// Delete task
const deleteTask = (taskId) => {
  const task = scheduledTasks.value.find((t) => t.id === taskId);
  if (task) {
    scheduledTasks.value = scheduledTasks.value.filter((t) => t.id !== taskId);
    saveScheduledTasks();
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务 ${task.name} 已删除 ===`,
      type: "info",
    });
    message.success("定时任务已删除");
  }
};

// Toggle task enabled state
const toggleTaskEnabled = (taskId, enabled) => {
  const task = scheduledTasks.value.find((t) => t.id === taskId);
  if (task) {
    task.enabled = enabled;
    saveScheduledTasks();
    message.success(`定时任务已${enabled ? "启用" : "禁用"}`);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务 ${task.name} 已${enabled ? "启用" : "禁用"} ===`,
      type: "info",
    });
  }
};

// 注: addTaskSaveLog 已从 @/utils/batch 导入，调用时需传入 addLog

// Reset run type related fields
const resetRunType = () => {
  if (taskForm.runType === "daily") {
    taskForm.cronExpression = "";
  } else {
    taskForm.runTime = undefined;
  }
};

// Select all tokens
const selectAllTokens = () => {
  taskForm.selectedTokens = tokens.value.map((token) => token.id);
};

// Deselect all tokens
const deselectAllTokens = () => {
  taskForm.selectedTokens = [];
};

// Select all tasks
const selectAllTasks = () => {
  taskForm.selectedTasks = availableTasks.map((task) => task.value);
};

// Deselect all tasks
const deselectAllTasks = () => {
  taskForm.selectedTasks = [];
};

// ======================
// Import/Export Config
// ======================

// Export all tokens and scheduled tasks configuration
const exportConfig = () => {
  try {
    // Get all valid token IDs
    const validTokenIds = new Set(tokens.value.map((t) => t.id));

    // Filter scheduled tasks: remove invalid token IDs from selectedTokens
    const filteredScheduledTasks = scheduledTasks.value
      .map((task) => ({
        ...task,
        selectedTokens:
          task.selectedTokens?.filter((tokenId) =>
            validTokenIds.has(tokenId),
          ) || [],
      }))
      .filter((task) => task.selectedTokens.length > 0); // Remove tasks with no valid tokens

    // Gather token settings
    const tokenSettings = [];
    tokens.value.forEach((token) => {
      const settings = localStorage.getItem(`daily-settings:${token.id}`);
      if (settings) {
        try {
          tokenSettings.push({
            tokenId: token.id,
            settings: JSON.parse(settings),
          });
        } catch (e) {
          console.warn(`Failed to parse settings for token ${token.id}`, e);
        }
      }
    });

    const exportData = {
      version: "1.2",
      exportTime: new Date().toISOString(),
      tokens: tokens.value.map((t) => ({
        id: t.id,
        name: t.name,
        token: t.token,
        server: t.server,
        serverId: t.serverId,
        roleId: t.roleId,
        wsUrl: t.wsUrl,
        remark: t.remark,
        importMethod: t.importMethod,
        sourceUrl: t.sourceUrl,
        upgradedToPermanent: true,
        upgradedAt: t.upgradedAt,
        updatedAt: t.updatedAt,
      })),
      scheduledTasks: filteredScheduledTasks,
      batchSettings: {
        boxCount: batchSettings.boxCount,
        fishCount: batchSettings.fishCount,
        recruitCount: batchSettings.recruitCount,
        defaultBoxType: batchSettings.defaultBoxType,
        defaultFishType: batchSettings.defaultFishType,
        commandDelay: batchSettings.commandDelay,
        taskDelay: batchSettings.taskDelay,
        actionDelay: batchSettings.actionDelay,
        battleDelay: batchSettings.battleDelay,
        longDelay: batchSettings.longDelay,
        maxActive: batchSettings.maxActive,
        tokenListColumns: batchSettings.tokenListColumns,
        smartArenaMode: batchSettings.smartArenaMode,
        arenaFormation: batchSettings.arenaFormation,
      },
      tokenSettings: tokenSettings,
      flexibleTemplates: flexibleTemplates.value,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `xyzw_config_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    message.success(
      `导出成功: ${exportData.tokens.length} 个账号, ${exportData.scheduledTasks.length} 个定时任务`,
    );
  } catch (error) {
    console.error("Export failed:", error);
    message.error("导出失败: " + error.message);
  }
};

// Import tokens and scheduled tasks configuration
const importConfig = async ({ file }) => {
  try {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const importData = JSON.parse(e.target.result);

        // Validate structure
        if (
          !importData.version ||
          !importData.tokens ||
          !importData.scheduledTasks
        ) {
          message.error("无效的配置文件格式");
          return;
        }

        let importedTokens = 0;
        let importedTasks = 0;

        // Import tokens
        if (Array.isArray(importData.tokens)) {
          importData.tokens.forEach((token) => {
            // Check if token already exists
            // 注意：BIN 导入的角色 token 字段为空（角色 Token 使用时才按需刷新），
            // 空字符串之间不能参与「相同 token」去重判断，否则会互相误判
            // 稳定键维度（2026-10-07）：token id = bin 内容 MD5，同角色重导后 id 必变，
            // 只按 id/token 查重会让同一角色出现两份 → 补 serverId:roleId 匹配
            const importKey = getStableTokenKey(token.serverId, token.roleId);
            const exists = gameTokens.value.some(
              (t) =>
                t.id === token.id ||
                (!!token.token && t.token === token.token) ||
                (importKey !== null &&
                  getStableTokenKey(t.serverId, t.roleId) === importKey),
            );
            if (!exists) {
              // Add new token directly to gameTokens (useLocalStorage)
              gameTokens.value.push({
                id:
                  token.id ||
                  "token_" + Date.now() + Math.random().toString(36).slice(2),
                name: token.name || "",
                token: token.token,
                server: token.server || "",
                serverId: token.serverId,
                roleId: token.roleId,
                wsUrl: token.wsUrl || null,
                remark: token.remark || "",
                importMethod: "import",
                sourceUrl: token.sourceUrl || null,
                upgradedToPermanent: true,
                upgradedAt: token.upgradedAt || null,
                updatedAt: token.updatedAt || new Date().toISOString(),
                createdAt: new Date().toISOString(),
                lastUsed: new Date().toISOString(),
              });
              importedTokens++;
            }
          });
        }

        // Import scheduled tasks
        if (Array.isArray(importData.scheduledTasks)) {
          importData.scheduledTasks.forEach((task) => {
            // Check if task already exists
            const exists = scheduledTasks.value.some((t) => t.id === task.id);
            if (!exists && task.id) {
              scheduledTasks.value.push(task);
              importedTasks++;
            }
          });
          saveScheduledTasks();
        }

        // Import batch settings if provided
        if (importData.batchSettings) {
          Object.assign(batchSettings, importData.batchSettings);
          saveBatchSettings();
        }

        // Import token settings
        if (Array.isArray(importData.tokenSettings)) {
          importData.tokenSettings.forEach((item) => {
            if (item.tokenId && item.settings) {
              localStorage.setItem(
                `daily-settings:${item.tokenId}`,
                JSON.stringify(item.settings),
              );
            }
          });
        }

        if (Array.isArray(importData.flexibleTemplates)) {
          const importedFlexibleTemplates = parseFlexibleTemplates(
            importData.flexibleTemplates,
          );
          const templatesById = new Map(
            flexibleTemplates.value.map((template) => [template.id, template]),
          );
          importedFlexibleTemplates.forEach((template) => {
            templatesById.set(template.id, template);
          });
          flexibleTemplates.value = [...templatesById.values()];
          saveFlexibleTemplates();
        }

        message.success(
          `导入成功: ${importedTokens} 个新账号, ${importedTasks} 个新定时任务`,
        );
      } catch (parseError) {
        console.error("Parse error:", parseError);
        message.error("解析配置文件失败");
      }
    };
    reader.readAsText(file.file);
  } catch (error) {
    console.error("Import failed:", error);
    message.error("导入失败: " + error.message);
  }
};

// ======================
// Scheduled Tasks Countdown
// ======================

// 注: parseCronField, calculateNextExecutionTime, formatTimeDifference 已从 @/utils/batch 导入

// Task countdowns ref
const taskCountdowns = ref({});
const nextExecutionTimes = ref({});

// Update countdowns for all tasks
const updateCountdowns = () => {
  const now = Date.now();

  scheduledTasks.value.forEach((task) => {
    if (!task.enabled) {
      // Clear countdown for disabled tasks
      delete taskCountdowns.value[task.id];
      return;
    }

    if (
      !nextExecutionTimes.value[task.id] ||
      nextExecutionTimes.value[task.id] <= now
    ) {
      // Calculate next execution time if not set or passed
      nextExecutionTimes.value[task.id] = calculateNextExecutionTime(task);
    }

    if (nextExecutionTimes.value[task.id]) {
      const timeDiff = nextExecutionTimes.value[task.id] - now;
      taskCountdowns.value[task.id] = {
        remainingTime: Math.max(0, timeDiff),
        formatted: formatTimeDifference(Math.max(0, timeDiff)),
        isNearExecution: timeDiff < 5 * 60 * 1000, // Less than 5 minutes
      };
    }
  });
};

// 计算最短倒计时任务
const shortestCountdownTask = computed(() => {
  if (scheduledTasks.value.length === 0) return null;

  let shortestTask = null;
  let shortestTime = Infinity;

  // 遍历所有任务，找到倒计时最短的任务
  scheduledTasks.value.forEach((task) => {
    if (!task.enabled) return;

    const countdown = taskCountdowns.value[task.id];
    if (countdown && countdown.remainingTime < shortestTime) {
      shortestTime = countdown.remainingTime;
      shortestTask = {
        task,
        countdown,
      };
    }
  });

  return shortestTask;
});

// Start countdown interval
let countdownInterval = null;

const startCountdown = () => {
  // Clear any existing interval
  if (countdownInterval) {
    clearInterval(countdownInterval);
  }

  // Update countdowns immediately
  updateCountdowns();

  // Update countdowns every second
  countdownInterval = setInterval(updateCountdowns, 1000);
};

// ======================
// Scheduled Tasks Scheduler
// ======================

// Initialize scheduled tasks from localStorage
loadScheduledTasks();

// Watch for changes to scheduledTasks for debugging
watch(
  scheduledTasks,
  (newVal) => {
    // Reset countdowns when tasks change
    nextExecutionTimes.value = {};
    taskCountdowns.value = {};
    updateCountdowns();
  },
  { deep: true },
);

// 修复TimePicker的"Invalid time value"错误：确保runTime的初始值不是null
watch(
  () => showTaskModal.value,
  (isVisible) => {
    if (isVisible && !taskForm.runTime) {
      // 当模态框显示且runTime为null时，将其设置为undefined
      taskForm.runTime = undefined;
    }
  },
);

// Task scheduler variables - moved to component level scope
const intervalId = ref(null);
let lastTaskExecution = null;
let healthCheckInterval = null;
const pageLoadTime = Date.now();

// Health check for the scheduler
const healthCheck = () => {
  // If interval is not running, restart it
  if (!intervalId.value) {
    console.error(
      `[${new Date().toISOString()}] Task scheduler interval is not running, restarting...`,
    );
    startScheduler();
  }

  // Add a safety mechanism to prevent isRunning from being stuck
  if (isRunning.value) {
    const now = Date.now();
    const tenMinutesAgo = now - 10 * 60 * 1000; // 10 minutes ago
    if (lastTaskExecution && lastTaskExecution < tenMinutesAgo) {
      console.error(
        `[${new Date().toISOString()}] isRunning has been true for more than 10 minutes, resetting to false`,
      );
      isRunning.value = false;
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "=== 检测到任务执行超时，已重置isRunning状态 ===",
        type: "warning",
      });
    }
  }

  // Check for page refresh
  if (batchSettings.enableRefresh && batchSettings.refreshInterval > 0) {
    const elapsedMinutes = (Date.now() - pageLoadTime) / 1000 / 60;
    if (elapsedMinutes >= batchSettings.refreshInterval) {
      if (!isRunning.value) {
        console.log(
          `[${new Date().toISOString()}] Refreshing page as scheduled (Interval: ${batchSettings.refreshInterval}m, Elapsed: ${elapsedMinutes.toFixed(1)}m)`,
        );
        window.location.reload();
      } else {
        console.log(
          `[${new Date().toISOString()}] Scheduled refresh postponed due to running task`,
        );
      }
    }
  }
};

// Start the scheduler
const startScheduler = () => {
  // Clear any existing interval first
  if (intervalId.value) {
    clearInterval(intervalId.value);
  }

  // Check every 10 seconds instead of 60 seconds for more timely task execution
  intervalId.value = setInterval(() => {
    try {
      const now = new Date();
      const currentTime = now.toLocaleTimeString("zh-CN", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });

      // Don't skip all tasks if isRunning is true, just skip individual task execution if already running
      const tasksToRun = scheduledTasks.value.filter((task) => task.enabled);

      if (tasksToRun.length === 0) {
        return;
      }

      tasksToRun.forEach((task) => {
        let shouldRun = false;
        let reason = "";

        if (task.runType === "daily") {
          // Check if current time matches the scheduled time
          const taskTime = task.runTime;
          const nowTime = now.toLocaleTimeString("zh-CN", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
          });
          shouldRun = nowTime === taskTime;
          reason = `currentTime=${nowTime}, taskTime=${taskTime}, match=${shouldRun}`;
        } else if (task.runType === "cron") {
          // Improved cron expression parsing using shared utility
          try {
            shouldRun = matchesCronExpression(task.cronExpression, now);
          } catch (error) {
            console.error(
              `[${new Date().toISOString()}] Error parsing cron expression ${task.cronExpression}:`,
              error,
            );
            addLog({
              time: currentTime,
              message: `=== 解析定时任务 ${task.name} 的Cron表达式失败: ${error.message} ===`,
              type: "error",
            });
            return;
          }
        }

        if (shouldRun) {
          // Check if the task was already executed in the last minute to avoid duplicate execution
          const taskExecutionKey = `${task.id}_${now.getDate()}_${now.getHours()}_${now.getMinutes()}`;
          const lastExecutionKey = localStorage.getItem(
            `lastTaskExecution_${task.id}`,
          );

          if (lastExecutionKey !== taskExecutionKey) {
            // Update last execution time
            localStorage.setItem(
              `lastTaskExecution_${task.id}`,
              taskExecutionKey,
            );

            // Execute the task
            lastTaskExecution = Date.now();
            executeScheduledTask(task);
          } else {
            // Only log once per minute to avoid spamming logs
            // But since we check every 10s, this might log multiple times if we don't track logged state
            // For now, we can skip logging "already executed" to keep logs clean
          }
        }
      });
    } catch (error) {
      console.error(
        `[${new Date().toISOString()}] Error in task scheduler:`,
        error,
      );
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 定时任务调度服务发生错误: ${error.message} ===`,
        type: "error",
      });
    }
  }, 10000); // Check every 10 seconds
};

// ==================== 月度任务「月末检查」 ====================
// 需求（master 2026-11-01）：每个自然月最后一天打开批量页时，自动连上 roleId 最小的
// 角色，读一次 activity_get 判断月度任务（钓鱼 320 / 竞技场 240）是否完成；未完成则弹
// **强制**提醒框（mask 不可点、无关闭按钮、无 ESC），必须点按钮关闭才能继续操作本页。
// 纯判定逻辑（是否月底 / 选最小 roleId / 完成度）在 utils/batch/monthEndCheck.js。
const monthEndChecking = ref(false);
const showMonthEndReminder = ref(false);
const monthEndReminder = ref(null); // { tokenName, serverId, roleId, items, missingItems, ... }
let monthEndCheckTimer = null;

/** 未完成项一句话摘要（弹框正文用，避免模板里塞 map/join） */
const monthEndMissingText = computed(() =>
  (monthEndReminder.value?.missingItems || [])
    .map((item) => `${item.label}（还差 ${Math.max(0, item.target - item.num)} 次）`)
    .join("、"),
);

/** 弹框标题：已完成（仅 ?monthEndCheck=1 强体检查时会走到）与未完成分开 */
const monthEndReminderTitle = computed(() =>
  monthEndReminder.value?.allDone
    ? "✅ 月度任务体检：两项都已达标"
    : "⚠️ 今天是本月最后一天，月度任务还没做完",
);

const monthEndLog = (text, type = "info") =>
  addLog({ time: new Date().toLocaleTimeString(), message: text, type });

/**
 * 验证入口：URL 带 `?monthEndCheck=1` 时无视「今天是不是月底」强制体检一次。
 * 平时完全无感（默认行为不变），只为非月末时能实测提醒链路（今天 11-01 就不是月末）。
 */
const isMonthEndCheckForced = () => {
  try {
    return (
      new URLSearchParams(window.location.search).get("monthEndCheck") === "1"
    );
  } catch {
    return false;
  }
};

/**
 * 跑一次月末检查。失败不拦人（只 warning），只有「明确读到未完成」才弹强制框 ——
 * 查不到进度时锁住用户是最差体验。
 */
const checkMonthEndMonthlyTasks = async () => {
  if (monthEndChecking.value) return;
  const forced = isMonthEndCheckForced();
  if (!forced && !isLastDayOfMonth()) return;
  if (isRunning.value) {
    monthEndLog(
      "今天是本月最后一天，但批量任务正在运行，跳过月度任务自动检查",
      "warning",
    );
    if (forced) {
      message.warning(
        "强制体检：批量任务正在运行，已跳过检查（等任务结束后再试）",
      );
    }
    return;
  }
  const token = pickLowestRoleIdToken(tokenStore.gameTokens);
  if (!token) {
    if (forced) message.warning("强制体检：本地没有可用角色，无法检查月度任务");
    return;
  }

  monthEndChecking.value = true;
  let openedConnection = false;
  const loading = message.loading(
    `本月最后一天：正在检查 ${token.name || token.id} 的月度任务…`,
    { duration: 0 },
  );
  try {
    monthEndLog(
      `${forced ? "（强制验证模式）" : ""}本月最后一天，开始检查月度任务（代表角色 ${token.name || token.id}，roleId ${token.roleId ?? "-"}）`,
      "info",
    );

    const status = tokenStore.getWebSocketStatus(token.id);
    if (status !== "connected") {
      if (status === "connecting" || status === "reconnecting") {
        // 已有别的流程在连这个角色：等它，别用 createWebSocketConnection 抢过来重连
        if (!(await waitForConnection(token.id, 45000))) {
          throw new Error("连接超时（等待已有连接）");
        }
      } else {
        openedConnection = true;
        await tokenStore.createWebSocketConnection(
          token.id,
          token.token,
          token.wsUrl,
          { monitorTimeout: false, autoRefresh: false },
        );
        // 45s：覆盖「BIN token 按需刷新 → 握手」全过程；页面默认 10s 对首连偏紧
        if (!(await waitForConnection(token.id, 45000))) {
          throw new Error("连接超时");
        }
      }
    }

    const result = await tokenStore.sendMessageWithPromise(
      token.id,
      "activity_get",
      {},
      15000,
    );
    const progress = evaluateMonthlyProgress(extractActivityPayload(result));

    if (!progress.valid) {
      monthEndLog(
        "月度任务进度响应无法解析（可能活动未开放），本次不弹提醒",
        "warning",
      );
      if (forced) {
        message.warning(
          "强制体检：月度任务进度响应无法解析（可能活动未开放或响应结构变化）",
        );
      }
      return;
    }
    if (progress.allDone) {
      monthEndLog(
        `月度任务已完成（钓鱼 ${progress.fishNum}/${progress.fishTarget}，竞技场 ${progress.arenaNum}/${progress.arenaTarget}）`,
        "success",
      );
      // 正常模式：已完成就静默（不打扰）。
      // 强制验证模式：已完成也要弹出来，否则「什么都没弹」会被误判成功能没生效。
      if (!forced) return;
      monthEndReminder.value = {
        tokenName: token.name || token.id,
        serverId: token.serverId ?? token.server ?? "-",
        roleId: token.roleId ?? "-",
        forced: true,
        ...progress,
      };
      showMonthEndReminder.value = true;
      return;
    }

    monthEndReminder.value = {
      tokenName: token.name || token.id,
      serverId: token.serverId ?? token.server ?? "-",
      roleId: token.roleId ?? "-",
      forced,
      ...progress,
    };
    showMonthEndReminder.value = true;
    monthEndLog(
      `⚠️ 月度任务未完成（钓鱼 ${progress.fishNum}/${progress.fishTarget}，竞技场 ${progress.arenaNum}/${progress.arenaTarget}），已弹出强制提醒`,
      "error",
    );
  } catch (error) {
    const reason = error?.message || String(error);
    monthEndLog(
      `月度任务自动检查失败：${reason}（请到上方「月度」标签手动确认进度）`,
      "warning",
    );
    message.warning(`月度任务自动检查失败：${reason}`);
  } finally {
    loading?.destroy?.();
    monthEndChecking.value = false;
    // 只为本次检查建立的连接用完即关；若已连接（用户本人在用）或任务已开跑则保留
    if (openedConnection && !isRunning.value) {
      try {
        await tokenStore.closeWebSocketConnection(token.id);
      } catch {
        /* 关连接失败不影响提醒 */
      }
    }
  }
};

// Debug: Log initial state when component mounts
onMounted(() => {
  // Start the task scheduler after all functions are initialized
  scheduleTaskExecution();
  // Start countdown timer
  startCountdown();
  loadTaskTemplates();
  loadFlexibleTemplates();
  // 每月最后一天：延迟 1.2s 让页面初始化/调度器先落地，再自动检查月度任务
  // （不 await，避免建连+token 刷新把首屏拖住）
  monthEndCheckTimer = setTimeout(() => {
    monthEndCheckTimer = null;
    void checkMonthEndMonthlyTasks();
  }, 1200);
});

// Cleanup countdown interval on unmount
onBeforeUnmount(() => {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  // 月末检查的延迟触发器：组件已卸载就别再建连
  if (monthEndCheckTimer) {
    clearTimeout(monthEndCheckTimer);
    monthEndCheckTimer = null;
  }

  // Cleanup task scheduler intervals
  if (intervalId.value) {
    clearInterval(intervalId.value);
    intervalId.value = null;
    addLog({
      time: new Date().toLocaleTimeString(),
      message: "=== 定时任务调度服务已停止 ===",
      type: "info",
    });
  }

  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
  }
});

// Task scheduler - ensure it runs properly
const scheduleTaskExecution = () => {
  // Log the start of the scheduler
  addLog({
    time: new Date().toLocaleTimeString(),
    message: "=== 定时任务调度服务已启动 ===",
    type: "info",
  });

  // Start the scheduler
  startScheduler();

  // Health check every 5 minutes instead of 1 hour for more frequent safety checks
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
  }
  healthCheckInterval = setInterval(healthCheck, 5 * 60 * 1000);

  // Initial health check
  healthCheck();
};

// Verify task dependencies - 只验证基础依赖，WebSocket连接由具体任务函数处理
const verifyTaskDependencies = async (task) => {
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 开始验证定时任务 ${task.name} 的依赖 ===`,
    type: "info",
  });

  // Verify localStorage is available
  try {
    localStorage.setItem("test", "test");
    localStorage.removeItem("test");
    addLog({
      time: new Date().toLocaleTimeString(),
      message: "✅ localStorage可用",
      type: "info",
    });
  } catch (error) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `❌ localStorage不可用: ${error.message}`,
      type: "error",
    });
    return false;
  }

  // Verify token store is available
  if (!tokenStore || !tokenStore.gameTokens) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: "❌ Token存储不可用",
      type: "error",
    });
    return false;
  }

  // Verify task functions exist
  for (const taskName of task.selectedTasks) {
    const taskFunction = eval(taskName);
    if (typeof taskFunction !== "function") {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `❌ 任务函数不存在: ${taskName}`,
        type: "error",
      });
      return false;
    }
  }

  // 直接使用所有选中的token，WebSocket连接由具体任务函数内部管理
  // ensureConnection函数会自动处理并行连接和连接池管理
  const connectedTokens = task.selectedTokens.map((tokenId) => {
    const tokenName =
      tokenStore.gameTokens.find((t) => t.id === tokenId)?.name || tokenId;
    return { id: tokenId, name: tokenName };
  });

  // Log connection status
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `✅ 将使用 ${connectedTokens.length} 个账号执行任务`,
    type: "info",
  });

  // Store connected tokens for execution
  task.connectedTokens = connectedTokens.map((t) => t.id);

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 定时任务 ${task.name} 的依赖验证通过，将执行 ${connectedTokens.length} 个账号 ===`,
    type: "success",
  });
  return true;
};

// Execute a scheduled task with dependency verification
const executeScheduledTask = async (task) => {
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 开始执行定时任务: ${task.name} ===`,
    type: "info",
  });

  try {
    // Verify dependencies before executing task
    const dependenciesValid = await verifyTaskDependencies(task);
    if (!dependenciesValid) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 定时任务 ${task.name} 依赖验证失败，取消执行 ===`,
        type: "error",
      });
      return;
    }

    // Filter out tokens that don't exist in current tokens.value
    const availableTokens = (
      task.connectedTokens || task.selectedTokens
    ).filter((tokenId) => {
      return tokens.value.some((t) => t.id === tokenId);
    });

    const missingTokens = (task.connectedTokens || task.selectedTokens).filter(
      (tokenId) => {
        return !tokens.value.some((t) => t.id === tokenId);
      },
    );

    if (missingTokens.length > 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `⚠️  跳过不存在的Token: ${missingTokens.join(", ")}`,
        type: "warning",
      });
    }

    if (availableTokens.length === 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 定时任务 ${task.name} 没有可用的Token，取消执行 ===`,
        type: "error",
      });
      return;
    }

    // Always use the latest selectedTokens from the task that exist in current tokens.value
    selectedTokens.value = [...availableTokens];

    // Execute selected tasks in parallel
    const taskPromises = task.selectedTasks.map(async (taskName) => {
      if (shouldStop.value) return;

      if (
        ["batchbaoku45", "batchbaoku13"].includes(taskName) &&
        !isbaokuActivityOpen.value
      ) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `跳过任务: ${availableTasks.find((t) => t.value === taskName)?.label || taskName} (不在宝库开放时间)`,
          type: "warning",
        });
        return;
      }

      if (
        ["batchmengjing", "batchBuyDreamItems"].includes(taskName) &&
        !ismengjingActivityOpen.value
      ) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `跳过任务: ${availableTasks.find((t) => t.value === taskName)?.label || taskName} (不在梦境开放时间)`,
          type: "warning",
        });
        return;
      }

      if (
        ["batchTopUpArena", "batchSmartTopUpArena", "batcharenafight"].includes(
          taskName,
        ) &&
        !isarenaActivityOpen.value
      ) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `跳过任务: ${availableTasks.find((t) => t.value === taskName)?.label || taskName} (不在竞技场开放时间)`,
          type: "warning",
        });
        return;
      }

      if (
        [
          "climbWeirdTower",
          "batchUseItems",
          "batchMergeItems",
          "batchSmartItemHandling",
          "batchClaimFreeEnergy",
        ].includes(taskName) &&
        !isWeirdTowerActivityOpen.value
      ) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `跳过任务: ${availableTasks.find((t) => t.value === taskName)?.label || taskName} (不在怪异塔开放时间)`,
          type: "warning",
        });
        return;
      }

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `执行任务: ${availableTasks.find((t) => t.value === taskName)?.label || taskName}`,
        type: "info",
      });

      // Call the task function dynamically
      const taskFunction = eval(taskName);
      if (typeof taskFunction === "function") {
        // For batch operations, pass isScheduledTask = true
        // 具体的batch任务函数内部会使用ensureConnection管理并行连接
        if (
          [
            "batchOpenBox",
            "batchSmartOpenBox",
            "batchOpenBoxByPoints",
            "batchFish",
            "batchRecruit",
            "batchLegacyGiftSendEnhanced",
          ].includes(taskName)
        ) {
          await taskFunction(true);
        } else {
          await taskFunction();
        }
      } else {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `任务函数不存在: ${taskName}`,
          type: "error",
        });
      }
    });

    // Wait for all tasks to complete
    await Promise.all(taskPromises);

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务执行完成: ${task.name} ===`,
      type: "success",
    });
  } catch (error) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 定时任务执行失败: ${error.message} ===`,
      type: "error",
    });
    console.error(
      `[${new Date().toISOString()}] Error executing scheduled task ${task.name}:`,
      error,
    );
  }
};

// 注: boxTypeOptions, fishTypeOptions 已从 @/utils/batch 导入

const openHelperModal = (type) => {
  helperType.value = type;
  showHelperModal.value = true;
};

// 批量功法残卷赠送相关方法
const clearRecipientError = () => {
  recipientIdError.value = "";
};

const validateRecipientId = (value) => {
  if (!value || value === "") {
    return true; // 允许为空，由按钮禁用控制
  }
  if (!Number.isInteger(Number(value)) || Number(value) <= 0) {
    recipientIdError.value = "请输入有效的数字ID";
    return false;
  }
  return true;
};

// 头像处理方法
const handleAvatarLoad = () => {
  isAvatarLoading.value = false;
  avatarLoadError.value = false;
};

const handleAvatarError = () => {
  isAvatarLoading.value = false;
  avatarLoadError.value = true;
};

const resetAvatarState = () => {
  isAvatarLoading.value = true;
  avatarLoadError.value = false;
};

const queryRecipientInfo = async () => {
  // 1. 输入验证
  if (!recipientIdInput.value || recipientIdInput.value === "") {
    recipientIdError.value = "请输入接收者ID";
    return;
  }

  const recipientId = Number(recipientIdInput.value);
  if (!Number.isInteger(recipientId) || recipientId <= 0) {
    recipientIdError.value = "请输入有效的数字ID";
    return;
  }

  // 2. 检查选中账号
  if (selectedTokens.value.length === 0) {
    recipientIdError.value = "请先选择要操作的角色";
    return;
  }

  // 3. 初始化状态
  isQueryingRecipient.value = true;
  recipientIdError.value = "";
  recipientInfo.value = null;
  // 重置头像状态
  resetAvatarState();

  const firstTokenId = selectedTokens.value[0];
  const token = tokens.value.find((t) => t.id === firstTokenId);
  let querySlotAcquired = false;

  // 记录开始查询
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 开始查询接收者信息: 使用账号 ${token.name} (ID: ${firstTokenId}) ===`,
    type: "info",
  });

  try {
    await waitForConnectionSlot();
    querySlotAcquired = true;

    // 确保WebSocket连接
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在建立WebSocket连接...`,
      type: "info",
    });

    // 使用现有的ensureConnection函数，它已经包含了重连机制
    await ensureConnection(firstTokenId, 2, true);

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `WebSocket连接成功`,
      type: "success",
    });

    // 发送查询命令
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `正在发送查询命令，接收者ID: ${recipientId}`,
      type: "info",
    });

    // 延长超时时间到10秒，确保有足够时间处理
    const resp = await tokenStore.sendMessageWithPromise(
      firstTokenId,
      "rank_getroleinfo",
      {
        bottleType: 0,
        includeBottleTeam: false,
        isSearch: false,
        roleId: recipientId,
      },
      10000,
    );

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `查询命令发送成功，正在处理响应...`,
      type: "info",
    });

    // 处理查询结果
    console.log("rank_getroleinfo 响应结果:", resp);

    // 兼容不同的响应结构
    const roleData = resp?.role || resp?.roleInfo;

    if (roleData) {
      // 构建完整的角色信息，移除等级和VIP字段
      recipientInfo.value = {
        roleId: roleData.roleId || roleData.role?.roleId,
        name: roleData.name || roleData.role?.name,
        // 添加头像URL
        avatarUrl:
          resp?.roleInfo?.headImg ||
          roleData?.headImg ||
          roleData?.role?.headImg ||
          "",
        // 战力转换为亿为单位
        power: (function (p) {
          const billion = 100000000;
          return (p / billion).toFixed(2);
        })(roleData.power || roleData.role?.power || 0),
        powerUnit: "亿",
        // 扩展更多角色信息
        serverName: roleData.serverName || roleData.role?.serverName || "",
        legionName: resp?.legionInfo?.name || "",
        legionId: resp?.legionInfo?.id || 0,
      };

      // 格式化角色名，处理特殊字符
      const displayName = recipientInfo.value.name || "未知角色";

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 查询成功: 找到角色 ${displayName} (ID: ${recipientInfo.value.roleId})，战力: ${recipientInfo.value.power}${recipientInfo.value.powerUnit} ===`,
        type: "success",
      });

      message.success("查询成功");
    } else {
      const errorMsg = "未找到该角色信息";
      recipientIdError.value = errorMsg;

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 查询失败: ${errorMsg} ===`,
        type: "error",
      });

      message.error(errorMsg);
    }
  } catch (error) {
    // 详细的错误处理
    console.error("查询接收者信息失败:", error);

    let errorMsg = "查询失败";
    let logType = "error";

    // 根据错误类型提供更友好的错误信息
    if (error.message.includes("连接失败")) {
      errorMsg = "WebSocket连接失败，请检查网络或账号状态";
    } else if (
      error.message.includes("timeout") ||
      error.message.includes("超时")
    ) {
      errorMsg = "查询超时，请稍后重试";
      logType = "warning";
    } else if (error.message.includes("200160")) {
      errorMsg = "功法系统未开启";
    } else {
      errorMsg = `查询失败: ${error.message}`;
    }

    recipientIdError.value = errorMsg;

    // 记录错误日志
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== ${errorMsg} ===`,
      type: logType,
    });

    // 显示用户友好的错误提示
    message.error(errorMsg);
  } finally {
    tokenStore.closeWebSocketConnection(firstTokenId);
    if (querySlotAcquired) {
      releaseConnectionSlot();
    }
    isQueryingRecipient.value = false;

    // 记录查询完成
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 查询操作完成 ===`,
      type: "info",
    });
  }
};

const confirmLegacyGift = async () => {
  if (!recipientIdInput.value || !recipientInfo.value) {
    message.error("请先查询并确认接收者信息");
    return;
  }

  if (!securityPassword.value) {
    message.error("请输入安全密码");
    return;
  }

  // 调用增强版批量赠送功能
  await batchLegacyGiftSendEnhanced();

  // 关闭模态框
  showLegacyGiftModal.value = false;
  // 清空安全密码
  securityPassword.value = "";
};

const executeHelper = () => {
  if (helperType.value === "fish") {
    // 钓鱼：10/帧 + 余数 1/帧（artifact_lottery 单发 1 服务端接受，2026-10-16 master 口径）
    if (!Number.isInteger(helperSettings.count) || helperSettings.count < 1) {
      message.warning("钓鱼数量必须 ≥ 1（每帧最多 10 次，尾数一帧结清）");
      return;
    }
  } else if (helperType.value !== "pointsBox") {
    // 开箱/招募：保持整批 10 口径（开箱服务端只认整批，招募日常任务暂不改）
    if (helperSettings.count % 10 !== 0 || helperSettings.count < 10) {
      message.warning("消耗数量必须是10的整数倍，最小为10");
      return;
    }
  }
  showHelperModal.value = false;
  if (helperType.value === "box") {
    batchOpenBox();
  } else if (helperType.value === "fish") {
    batchFish();
  } else if (helperType.value === "recruit") {
    batchRecruit();
  } else if (helperType.value === "pointsBox") {
    batchOpenBoxByPoints();
  }
};

// Dream Buy Modal Logic
const showDreamBuyModal = ref(false);
const dreamBuyList = ref([]);

const openDreamBuyModal = () => {
  // Load saved settings
  dreamBuyList.value = batchSettings.dreamPurchaseList || [];
  showDreamBuyModal.value = true;
};

const toggleDreamItem = (itemKey, checked) => {
  if (checked) {
    if (!dreamBuyList.value.includes(itemKey)) {
      dreamBuyList.value.push(itemKey);
    }
  } else {
    dreamBuyList.value = dreamBuyList.value.filter((k) => k !== itemKey);
  }
};

const saveDreamBuyConfig = () => {
  // Save settings
  batchSettings.dreamPurchaseList = [...dreamBuyList.value];
  saveBatchSettings();

  showDreamBuyModal.value = false;
  message.success("梦境购买配置已保存");
};

const selectGoldItems = () => {
  const newSelection = new Set(dreamBuyList.value);

  for (const merchantId in goldItemsConfig) {
    const items = goldItemsConfig[merchantId];
    items.forEach((index) => {
      newSelection.add(`${merchantId}-${index}`);
    });
  }

  dreamBuyList.value = Array.from(newSelection);
};

const selectAllItems = () => {
  const newSelection = new Set(dreamBuyList.value);

  for (const merchantId in merchantConfig) {
    const items = merchantConfig[merchantId].items;
    items.forEach((_, index) => {
      newSelection.add(`${merchantId}-${index}`);
    });
  }

  dreamBuyList.value = Array.from(newSelection);
};

const clearAllItems = () => {
  dreamBuyList.value = [];
};

// 注: formationOptions, bossTimesOptions 已从 @/utils/batch 导入

const loadSettings = (tokenId) => {
  try {
    const raw = localStorage.getItem(`daily-settings:${tokenId}`);
    const defaultSettings = {
      towerFormation: "current",
      bossFormation: 1,
      bossTimes: 2,
      skinChallengeTargets: [...defaultSkinChallengeTargets],
      claimBottle: true,
      payRecruit: true,
      openBox: true,
      arenaEnable: true,
      claimHangUp: true,
      claimEmail: true,
      blackMarketPurchase: true,
    };
    return raw ? { ...defaultSettings, ...JSON.parse(raw) } : defaultSettings;
  } catch (error) {
    console.error("Failed to load settings:", error);
    return null;
  }
};

const openSettings = (token) => {
  currentSettingsTokenId.value = token.id;
  currentSettingsTokenName.value = token.name;
  const saved = loadSettings(token.id);
  Object.assign(currentSettings, saved);
  showSettingsModal.value = true;
};

const saveSettings = () => {
  if (currentSettingsTokenId.value) {
    localStorage.setItem(
      `daily-settings:${currentSettingsTokenId.value}`,
      JSON.stringify(currentSettings),
    );
    message.success(`已保存 ${currentSettingsTokenName.value} 的设置`);
    showSettingsModal.value = false;
  }
};

// 清除当前账号的独立设置：删除 localStorage 条目，回到未设置状态
const clearSettings = () => {
  if (!currentSettingsTokenId.value) return;
  const key = `daily-settings:${currentSettingsTokenId.value}`;
  const existed = localStorage.getItem(key) !== null;
  localStorage.removeItem(key);
  if (existed) {
    message.success(`已清除 ${currentSettingsTokenName.value} 的独立设置（恢复为未设置状态）`);
  } else {
    message.info(`${currentSettingsTokenName.value} 原本没有独立设置`);
  }
  showSettingsModal.value = false;
};

// ===== 批量角色设置（弹窗字段与单角色齿轮完全一致）=====
// 语义（master 2026-10-03）：
//   · 「应用到 N 个账号」= 整份覆盖每个选中角色的 daily-settings（与齿轮「保存设置」一致）
//   · 「清除全部设置」= 删除 localStorage 条目（与齿轮「清除设置」一致）
//   · 只影响单角色独立配置，不碰自由/旧任务模板（两条路径独立）
// 预填策略：逐字段统计选中账号现有值——全部一致则预填该值（可当「复制一份配置」用），
//           有分歧则预填默认值（避免误以为分歧值是共识）。
const showBatchTokenSettingsModal = ref(false);
const batchTokenSettings = reactive({
  towerFormation: "current",
  bossFormation: 1,
  bossTimes: 2,
  skinChallengeTargets: [...defaultSkinChallengeTargets],
  claimBottle: true,
  claimHangUp: true,
  arenaEnable: true,
  openBox: true,
  claimEmail: true,
  blackMarketPurchase: true,
  payRecruit: true,
});
const batchTokenSettingsCount = computed(() => (selectedTokens.value || []).length);

/** 批量弹窗用的默认值（与 loadSettings 的 defaultSettings 同源口径） */
const batchSettingsDefaults = () => ({
  towerFormation: "current",
  bossFormation: 1,
  bossTimes: 2,
  skinChallengeTargets: [...defaultSkinChallengeTargets],
  claimBottle: true,
  claimHangUp: true,
  arenaEnable: true,
  openBox: true,
  claimEmail: true,
  blackMarketPurchase: true,
  payRecruit: true,
});

/** 逐字段找选中账号的「共同值」；有分歧的字段回落默认值 */
const presetBatchTokenSettings = () => {
  const ids = [...(selectedTokens.value || [])];
  const defaults = batchSettingsDefaults();
  const savedList = ids.map((id) => loadSettings(id)).filter(Boolean);
  const next = defaults;

  if (savedList.length > 0) {
    const scalarKeys = [
      "towerFormation",
      "bossFormation",
      "bossTimes",
      "claimBottle",
      "claimHangUp",
      "arenaEnable",
      "openBox",
      "claimEmail",
      "blackMarketPurchase",
      "payRecruit",
    ];
    for (const key of scalarKeys) {
      const values = savedList.map((s) => JSON.stringify(s[key]));
      const unique = new Set(values);
      if (unique.size === 1) {
        next[key] = savedList[0][key];
      }
    }
    // 换皮闯关目标：数组，需逐项比较
    const targetSets = savedList.map((s) =>
      JSON.stringify([...(s.skinChallengeTargets || [])].sort()),
    );
    if (new Set(targetSets).size === 1) {
      next.skinChallengeTargets = [...(savedList[0].skinChallengeTargets || [])];
    }
  }

  for (const key of Object.keys(next)) {
    if (key === "skinChallengeTargets") {
      batchTokenSettings[key] = [...next[key]];
    } else {
      batchTokenSettings[key] = next[key];
    }
  }
};

const openBatchTokenSettings = () => {
  const ids = [...(selectedTokens.value || [])];
  if (ids.length < 2) {
    message.warning("请至少勾选 2 个账号");
    return;
  }
  if (isRunning.value) {
    message.warning("任务运行中，无法修改账号设置");
    return;
  }
  presetBatchTokenSettings();
  showBatchTokenSettingsModal.value = true;
};

/** 确认框用的设置摘要（完整列出将写入的值） */
const describeBatchTokenSettings = () => {
  const formationLabel = (v) =>
    currentFormationOptions.find((o) => o.value === v)?.label ?? String(v);
  const timesLabel = (v) => bossTimesOptions.find((o) => o.value === v)?.label ?? `${v}次`;
  const targets = batchTokenSettings.skinChallengeTargets;
  const targetText = targets.length
    ? skinChallengeTargetOptions
        .filter((o) => targets.includes(o.value))
        .map((o) => o.label)
        .join("、")
    : "不选（跳过）";
  const onOff = (v) => (v ? "开" : "关");
  return (
    `爬塔阵容=${formationLabel(batchTokenSettings.towerFormation)}` +
    `，BOSS阵容=${formationLabel(batchTokenSettings.bossFormation)}` +
    `，BOSS${timesLabel(batchTokenSettings.bossTimes)}` +
    `，换皮目标=${targetText}` +
    `，领罐子=${onOff(batchTokenSettings.claimBottle)}` +
    `，领挂机=${onOff(batchTokenSettings.claimHangUp)}` +
    `，竞技场=${onOff(batchTokenSettings.arenaEnable)}` +
    `，智能开箱=${onOff(batchTokenSettings.openBox)}` +
    `，领邮件=${onOff(batchTokenSettings.claimEmail)}` +
    `，黑市=${onOff(batchTokenSettings.blackMarketPurchase)}` +
    `，付费招募=${onOff(batchTokenSettings.payRecruit)}`
  );
};

/**
 * 批量应用：整份覆盖每个选中角色的独立设置。
 * ⚠️ 与「按字段覆盖」不同——这是把弹窗里的整套值写到每个账号，
 *    未在弹窗中展示的隐藏字段（若有）会被丢弃，与齿轮「保存设置」语义一致。
 */
const applyBatchTokenSettings = () => {
  const ids = [...(selectedTokens.value || [])];
  if (ids.length < 2) {
    message.warning("请至少勾选 2 个账号");
    return;
  }
  if (isRunning.value) {
    message.warning("任务运行中，无法修改账号设置");
    return;
  }

  const names = ids
    .map((id) => tokens.value.find((t) => t.id === id)?.name || id)
    .slice(0, 3)
    .join("、");
  const more = ids.length > 3 ? ` 等 ${ids.length} 个账号` : "";
  const confirmed = window.confirm(
    `确定把以下设置应用到 ${names}${more} 吗？\n\n【${describeBatchTokenSettings()}】\n\n` +
      `注意：会整份覆盖这些账号的现有独立设置；只影响单角色设置，不影响模板。`,
  );
  if (!confirmed) {
    message.info("已取消");
    return;
  }

  let ok = 0;
  let skipped = 0;
  for (const id of ids) {
    try {
      const payload = {
        ...batchTokenSettings,
        skinChallengeTargets: [...batchTokenSettings.skinChallengeTargets],
      };
      localStorage.setItem(`daily-settings:${id}`, JSON.stringify(payload));
      ok++;
    } catch (error) {
      console.error(`批量设置失败 ${id}:`, error);
      skipped++;
    }
  }

  if (skipped > 0) {
    message.warning(`应用完成：成功 ${ok} 个，失败 ${skipped} 个`);
  } else {
    message.success(`已应用到 ${ok} 个账号`);
  }
  showBatchTokenSettingsModal.value = false;
};

/** 批量清除：删除选中账号的全部独立设置（与齿轮「清除设置」一致） */
const clearBatchTokenSettings = () => {
  const ids = [...(selectedTokens.value || [])];
  if (ids.length < 2) {
    message.warning("请至少勾选 2 个账号");
    return;
  }
  if (isRunning.value) {
    message.warning("任务运行中，无法修改账号设置");
    return;
  }

  const names = ids
    .map((id) => tokens.value.find((t) => t.id === id)?.name || id)
    .slice(0, 3)
    .join("、");
  const more = ids.length > 3 ? ` 等 ${ids.length} 个账号` : "";
  const confirmed = window.confirm(
    `确定清除 ${names}${more} 的全部独立设置吗？\n\n` +
      `清除后这些账号恢复为「未设置」状态（各字段用默认值），与单角色齿轮的「清除设置」一致。`,
  );
  if (!confirmed) {
    message.info("已取消");
    return;
  }

  let ok = 0;
  let skipped = 0;
  for (const id of ids) {
    try {
      localStorage.removeItem(`daily-settings:${id}`);
      ok++;
    } catch (error) {
      console.error(`批量清除失败 ${id}:`, error);
      skipped++;
    }
  }

  if (skipped > 0) {
    message.warning(`清除完成：成功 ${ok} 个，失败 ${skipped} 个`);
  } else {
    message.success(`已清除 ${ok} 个账号的独立设置`);
  }
  showBatchTokenSettingsModal.value = false;
};

// Task Template Functions
const openTaskTemplateModal = () => {
  // 加载模板列表
  loadTaskTemplates();
  // 重置当前模板
  Object.assign(currentTemplate, {
    towerFormation: "current",
    bossFormation: 1,
    bossTimes: 2,
    skinChallengeTargets: [...defaultSkinChallengeTargets],
    claimBottle: true,
    payRecruit: true,
    openBox: true,
    arenaEnable: true,
    claimHangUp: true,
    claimEmail: true,
    blackMarketPurchase: true,
  });
  currentTemplateName.value = "";
  showTaskTemplateModal.value = true;
};

const loadTaskTemplates = () => {
  const templates = localStorage.getItem("task-templates");
  const parsed = templates ? JSON.parse(templates) : [];
  const coloredTemplates = ensureTemplateColors(
    Array.isArray(parsed) ? parsed : [],
  );
  taskTemplates.value = coloredTemplates;
  return coloredTemplates;
};

const openApplyTemplateModal = () => {
  // 加载模板列表
  loadTaskTemplates();
  // 重置选择
  selectedTemplateId.value = null;
  selectedTokensForApply.value = [];
  showApplyTemplateModal.value = true;
};

const handleSelectAllForApply = (checked) => {
  if (checked) {
    selectedTokensForApply.value = sortedTokens.value.map((token) => token.id);
  } else {
    selectedTokensForApply.value = [];
  }
};

const applyTemplate = () => {
  if (!selectedTemplateId.value || selectedTokensForApply.value.length === 0) {
    message.error("请选择模板和要应用的账号");
    return;
  }

  // 找到选中的模板
  const templates = loadTaskTemplates();
  if (String(selectedTemplateId.value) === DEFAULT_TEMPLATE_ID) {
    resetTokensToDefault(selectedTokensForApply.value);
    message.success(
      `已将 ${selectedTokensForApply.value.length} 个账号恢复为默认模板`,
    );
    showApplyTemplateModal.value = false;
    return;
  }

  const template = templates.find((t) => t.id === selectedTemplateId.value);
  if (!template) {
    message.error("模板不存在");
    return;
  }

  saveTemplateToTokens(template, selectedTokensForApply.value);

  message.success(
    `已成功应用模板到 ${selectedTokensForApply.value.length} 个账号`,
  );
  showApplyTemplateModal.value = false;
};

// Template Manager Functions
const openTemplateManagerModal = () => {
  // 加载模板列表
  loadTaskTemplates();
  showTemplateManagerModal.value = true;
};

const openEditTemplateModal = (template) => {
  // 加载模板数据到当前编辑模板
  currentTemplateId.value = template.id;
  currentTemplateName.value = template.name;
  Object.assign(currentTemplate, template.settings);
  // 竞技场阵容已统一到批量设置，旧模板数据中的残留字段不再保存
  delete currentTemplate.arenaFormation;
  showTaskTemplateModal.value = true;
};

const updateTaskTemplate = () => {
  if (!currentTemplateName.value.trim()) {
    message.error("请输入模板名称");
    return;
  }

  // 找到并更新模板
  const templates = loadTaskTemplates();
  const templateIndex = templates.findIndex(
    (t) => t.id === currentTemplateId.value,
  );
  if (templateIndex === -1) {
    message.error("模板不存在");
    return;
  }

  // 更新模板
  templates[templateIndex] = {
    ...templates[templateIndex],
    name: currentTemplateName.value.trim(),
    settings: {
      ...currentTemplate,
    },
    updatedAt: new Date().toISOString(),
  };

  // 保存模板到localStorage
  localStorage.setItem("task-templates", JSON.stringify(templates));

  // 更新模板列表
  taskTemplates.value = templates;

  message.success(`已更新模板 "${templates[templateIndex].name}"`);
  showTaskTemplateModal.value = false;

  // 重置编辑状态
  resetTemplateForm();
};

const deleteTaskTemplate = (templateId) => {
  // 确认删除
  if (confirm("确定要删除这个模板吗？")) {
    // 找到并删除模板
    const templates = loadTaskTemplates();
    const filteredTemplates = templates.filter((t) => t.id !== templateId);

    // 保存模板到localStorage
    localStorage.setItem("task-templates", JSON.stringify(filteredTemplates));

    // 更新模板列表
    taskTemplates.value = filteredTemplates;

    message.success("模板已删除");
  }
};

const resetTemplateForm = () => {
  currentTemplateId.value = null;
  currentTemplateName.value = "";
  Object.assign(currentTemplate, {
    towerFormation: "current",
    bossFormation: 1,
    bossTimes: 2,
    skinChallengeTargets: [...defaultSkinChallengeTargets],
    claimBottle: true,
    payRecruit: true,
    openBox: true,
    arenaEnable: true,
    claimHangUp: true,
    claimEmail: true,
    blackMarketPurchase: true,
  });
};

const openAccountTemplateModal = () => {
  // 加载账号模板引用关系
  loadAccountTemplateReferences();
  showAccountTemplateModal.value = true;
};

const loadAccountTemplateReferences = () => {
  const templates = loadTaskTemplates();
  const references = [];

  // 遍历所有账号，获取其模板引用
  sortedTokens.value.forEach((token) => {
    const settingsStr = localStorage.getItem(`daily-settings:${token.id}`);
    if (settingsStr) {
      try {
        const settings = JSON.parse(settingsStr);
        const templateId = settings.templateId;
        const template = templates.find((t) => t.id === templateId);

        references.push({
          tokenId: token.id,
          tokenName: token.name,
          templateId: templateId,
          templateName: template ? template.name : "未引用模板",
          templateColor: template?.color || null,
        });
      } catch (e) {
        console.error(`解析账号 ${token.name} 的设置失败:`, e);
      }
    } else {
      // 没有设置的账号
      references.push({
        tokenId: token.id,
        tokenName: token.name,
        templateId: null,
        templateName: "未引用模板",
        templateColor: null,
      });
    }
  });

  accountTemplateReferences.value = references;
  filteredAccountTemplates.value = references;
};

const filterAccountTemplates = () => {
  if (!selectedTemplateForFilter.value) {
    filteredAccountTemplates.value = accountTemplateReferences.value;
  } else {
    filteredAccountTemplates.value = accountTemplateReferences.value.filter(
      (item) => item.templateId === selectedTemplateForFilter.value,
    );
  }
};

const openNewTemplateModal = () => {
  // 重置表单，准备创建新模板
  resetTemplateForm();
  showTaskTemplateModal.value = true;
};

// 修改saveTaskTemplate函数，支持新增和编辑
const saveTaskTemplate = () => {
  if (!currentTemplateName.value.trim()) {
    message.error("请输入模板名称");
    return;
  }

  const templates = loadTaskTemplates();

  if (currentTemplateId.value) {
    // 更新现有模板
    updateTaskTemplate();
  } else {
    // 创建新模板
    const template = {
      id: Date.now().toString(),
      name: currentTemplateName.value.trim(),
      color: getRandomTemplateColor(
        new Set(templates.map((item) => item.color).filter(Boolean)),
      ),
      settings: {
        ...currentTemplate,
      },
      createdAt: new Date().toISOString(),
    };

    // 添加新模板
    templates.push(template);
    localStorage.setItem("task-templates", JSON.stringify(templates));

    // 更新模板列表
    taskTemplates.value = templates;

    message.success(`已保存模板 "${template.name}"`);
    showTaskTemplateModal.value = false;

    // 重置表单
    resetTemplateForm();
  }
};

const currentRunningTokenId = ref(null);
const currentProgress = ref(0);
const progressTokenIds = ref([]);
// 日志用「定长环形槽 + 指针覆盖」维护：写满后只替换最早那一格，数组不整体位移，
// 渲染层因此只更新真正变化的那一行（原实现每行 slice(-max) 会让 1000 行文字被整体重写，
// 手机 4x 降频下实测 77.5ms/条 → 改后 6.5ms/条，见 test/logRing.test.js 的引用稳定性断言）
// 「最大日志条目」上限：行数越多，每条日志触发的重排成本越高（手机 4x 降频实测
// 1000 行约 6.5ms/条、3000 行约 198ms/条），别让设置项把 1000 行撑成几千行
const LOG_MAX_HARD_LIMIT = 2000;
const logRing = createLogRing(batchSettings.maxLogEntries || LOG_MAX_HARD_LIMIT);
const logVersion = ref(0);
const logs = computed(() => {
  logVersion.value; // 依赖写入版本
  return logRing.toArray();
});
const logContainer = ref(null);
const autoScrollLog = ref(true);
const filterErrorsOnly = ref(false);
const errorCount = computed(() => {
  logVersion.value;
  return logRing.errorCount;
});

// 「最大日志条目」改了要同步环形容量（保留最新 N 条）
watch(
  () => batchSettings.maxLogEntries || LOG_MAX_HARD_LIMIT,
  (value) => {
    logRing.setMax(value);
    logVersion.value = logRing.version;
  },
);

const filteredLogs = computed(() => {
  if (filterErrorsOnly.value) {
    return logs.value.filter((log) => log.type === "error");
  }
  return logs.value;
});

const currentRunningTokenName = computed(() => {
  const t = tokens.value.find((x) => x.id === currentRunningTokenId.value);
  return t ? t.name : "";
});

let wasRunning = false;
const updateCurrentProgress = () => {
  const tokenIds = progressTokenIds.value;
  if (tokenIds.length === 0) {
    currentProgress.value = 0;
    return;
  }

  const finishedCount = tokenIds.filter((tokenId) =>
    ["completed", "failed"].includes(tokenStatus.value[tokenId]),
  ).length;
  currentProgress.value = Math.floor((finishedCount / tokenIds.length) * 100);
};

watch(
  [isRunning, tokenStatus],
  ([running]) => {
    if (running && !wasRunning) {
      progressTokenIds.value = [...selectedTokens.value];
      currentProgress.value = 0;
    }

    if (running) {
      updateCurrentProgress();
    }

    wasRunning = running;
  },
  { deep: true },
);

// Selection logic
const isAllSelected = computed(
  () =>
    selectedTokens.value.length === tokens.value.length &&
    tokens.value.length > 0,
);
const isIndeterminate = computed(
  () =>
    selectedTokens.value.length > 0 &&
    selectedTokens.value.length < tokens.value.length,
);

const handleSelectAll = (checked) => {
  if (checked) {
    selectedTokens.value = tokens.value.map((t) => t.id);
  } else {
    selectedTokens.value = [];
  }
};

const getStatusType = (tokenId) => {
  const status = tokenStatus.value[tokenId];
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (status === "running") return "info";
  return "default";
};

const getStatusText = (tokenId) => {
  const status = tokenStatus.value[tokenId];
  if (status === "completed") return "已完成";
  if (status === "failed") return "失败";
  if (status === "running") return "执行中";
  if (status === "waiting") return "等待中";
  return "未执行";
};

const statusSelectionOptions = [
  { label: "未执行", value: "unstarted", type: "default" },
  { label: "等待中", value: "waiting", type: "default" },
  { label: "执行中", value: "running", type: "info" },
  { label: "已完成", value: "completed", type: "success" },
  { label: "失败", value: "failed", type: "error" },
];

const hasTokenStatus = computed(() => Object.keys(tokenStatus.value).length > 0);

const selectTokensByStatus = (status) => {
  selectedTokens.value = sortedTokens.value
    .filter((token) => {
      const tokenStatusValue = tokenStatus.value[token.id];
      return status === "unstarted"
        ? !tokenStatusValue
        : tokenStatusValue === status;
    })
    .map((token) => token.id);
};

const clearTokenStatuses = () => {
  tokenStatus.value = {};
  message.success("已清空所有账号状态");
};

// =====================
// Token分组管理相关方法
// =====================

/**
 * 创建新分组
 */
const createNewGroup = () => {
  if (!newGroupName.value.trim()) {
    message.warning("请输入分组名称");
    return;
  }

  const newGroup = tokenStore.createTokenGroup(
    newGroupName.value.trim(),
    newGroupColor.value,
  );

  // 添加选中的Token到新分组
  if (newGroupSelectedTokens.value.length > 0) {
    newGroupSelectedTokens.value.forEach((tokenId) => {
      tokenStore.addTokenToGroup(newGroup.id, tokenId);
    });
  }

  message.success("分组创建成功");
  newGroupName.value = "";
  newGroupColor.value = "#1677ff";
  newGroupSelectedTokens.value = [];
};

const selectAllNewGroup = () => {
  newGroupSelectedTokens.value = sortedTokens.value.map((t) => t.id);
};

const deselectAllNewGroup = () => {
  newGroupSelectedTokens.value = [];
};

/**
 * 删除分组
 */
const deleteGroup = (groupId) => {
  if (confirm("确定要删除这个分组吗？分组中的token不会被删除。")) {
    tokenStore.deleteTokenGroup(groupId);
    message.success("分组已删除");
  }
};

/**
 * 保存编辑的分组
 */
const saveEditGroup = () => {
  if (!editingGroupId.value) return;

  if (!editingGroupName.value.trim()) {
    message.warning("请输入分组名称");
    return;
  }

  tokenStore.updateTokenGroup(editingGroupId.value, {
    name: editingGroupName.value.trim(),
    color: editingGroupColor.value,
  });

  message.success("分组已更新");
  editingGroupId.value = null;
  editingGroupName.value = "";
  editingGroupColor.value = "";
};

/**
 * 开始编辑分组
 */
const startEditGroup = (groupId) => {
  const group = tokenGroups.value.find((g) => g.id === groupId);
  if (group) {
    editingGroupId.value = groupId;
    editingGroupName.value = group.name;
    editingGroupColor.value = group.color;
  }
};

/**
 * 取消编辑分组
 */
const cancelEditGroup = () => {
  editingGroupId.value = null;
  editingGroupName.value = "";
  editingGroupColor.value = "";
};

/**
 * 切换分组选择状态
 */
const toggleGroupSelection = (groupId) => {
  const index = selectedGroups.value.indexOf(groupId);
  if (index > -1) {
    selectedGroups.value.splice(index, 1);
  } else {
    selectedGroups.value.push(groupId);
  }

  // 更新selectedTokens
  updateSelectedTokensFromGroups();
};

/**
 * 判断分组是否被选中
 */
const isGroupSelected = (groupId) => {
  return selectedGroups.value.includes(groupId);
};

/**
 * 导出当前分组信息（仅 tokenGroups，不含任何 token 密钥）。
 * 复制到剪贴板 + 下载 .json，方便从电脑拷贝到手机。
 */
const exportGroupsFromBatch = async () => {
  if (!tokenGroups.value || tokenGroups.value.length === 0) {
    message.warning("当前还没有分组，先去「管理分组」建好再导出");
    return;
  }
  const text = serializeGroupExport(
    buildGroupExport({
      includeTokenGroups: true,
      includeMgGroups: false,
      includeSaltFieldTeams: false,
    }),
  );
  try {
    await copyToClipboard(text);
    message.success("分组已复制到剪贴板，去手机粘贴即可");
  } catch (e) {
    message.error("复制失败：" + (e && e.message ? e.message : e));
  }
  downloadJson(defaultExportFilename(), text);
};

/**
 * 根据选中的分组更新selectedTokens
 */
const updateSelectedTokensFromGroups = () => {
  const tokenIds = new Set();

  selectedGroups.value.forEach((groupId) => {
    const validTokenIds = tokenStore.getValidGroupTokenIds(groupId);
    validTokenIds.forEach((id) => tokenIds.add(id));
  });

  selectedTokens.value = Array.from(tokenIds);
};

/**
 * 一键清除所有分组选择
 */
const clearAllGroupSelection = () => {
  selectedGroups.value = [];
  selectedTokens.value = [];
};

/**
 * 添加token到分组
 */
const addTokenToSelectedGroup = (groupId, tokenId) => {
  tokenStore.addTokenToGroup(groupId, tokenId);
  message.success("已将token添加到分组");
};

/**
 * 从分组移除token
 */
const removeTokenFromSelectedGroup = (groupId, tokenId) => {
  tokenStore.removeTokenFromGroup(groupId, tokenId);
  message.success("已将token从分组移除");
};

/**
 * 获取分组中有效的token ID列表（用于模板中展示）
 */
const getValidGroupTokenIds = (groupId) => {
  return tokenStore.getValidGroupTokenIds(groupId);
};

/**
 * 获取分组中的token列表
 */
const getGroupTokenList = (groupId) => {
  const tokenIds = tokenStore.getValidGroupTokenIds(groupId);
  return tokens.value.filter((t) => tokenIds.includes(t.id));
};

// 注: pickArenaTargetId, FISH_TARGET, ARENA_TARGET, getTodayStartSec, isTodayAvailable, calculateMonthProgress 已从 @/utils/batch 导入

// .log-item 开了 content-visibility 后，没渲染过的行先用 contain-intrinsic-size 的估算高度占位，
// 跳到底之后这些行要过一帧才按真实高度参与排版、把内容撑长 ⇒ 连盯 3 帧补滚，才能真正贴底
let keepBottomRaf = 0;
let keepBottomFrames = 0;
const stepKeepBottom = () => {
  keepBottomRaf = 0;
  const el = logContainer.value;
  if (el && autoScrollLog.value) el.scrollTop = el.scrollHeight;
  keepBottomFrames -= 1;
  if (keepBottomFrames > 0) keepBottomRaf = requestAnimationFrame(stepKeepBottom);
};
const scrollLogToBottom = () => {
  const el = logContainer.value;
  if (!el || !autoScrollLog.value) return;
  el.scrollTop = el.scrollHeight;
  if (typeof requestAnimationFrame !== "function") return;
  keepBottomFrames = 3;
  if (!keepBottomRaf) keepBottomRaf = requestAnimationFrame(stepKeepBottom);
};

const addLog = (log) => {
  // 写入环形缓冲（满了自动覆盖最早一行），日志条数上限由 ring capacity 保证
  logRing.push(log);
  logVersion.value = logRing.version;

  // 尝试DOM操作，但不依赖nextTick确保日志显示
  // 在后台运行时，浏览器可能会限制DOM操作
  try {
    scrollLogToBottom();
  } catch (error) {
    // 忽略DOM操作错误，确保日志数据仍然被记录
    console.warn("Failed to scroll log container:", error);
  }

  // 同时使用nextTick作为后备，确保在页面回到前台时能正确滚动
  nextTick(() => {
    try {
      scrollLogToBottom();
    } catch (error) {
      // 忽略错误
    }
  });
};

watch(autoScrollLog, (newValue) => {
  if (newValue && logContainer.value) {
    nextTick(() => {
      try {
        scrollLogToBottom();
      } catch (error) {
        // 忽略DOM操作错误
        console.warn("Failed to scroll log container:", error);
      }
    });
  }
});

/** 连接诊断导出：把录制的 authuser/WS token/逐命令请求响应 dump 成 JSONL（bin 实测对比用） */
const exportConnectionDiagnostics = () => {
  const entries = tokenStore.getConnectionDiagnostics();
  if (entries.length === 0) {
    message.warning("没有诊断记录：先勾选「连接诊断」再跑一次任务");
    return;
  }
  const text = entries.map((entry) => JSON.stringify(entry)).join("\n");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const blob = new Blob([text], { type: "application/x-ndjson" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `wss-diag-${stamp}.jsonl`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  message.success(`已导出 ${entries.length} 条诊断记录`);
};

const copyLogs = async () => {
  if (logs.value.length === 0) {
    message.warning("没有可复制的日志");
    return;
  }
  const logText = logs.value
    .map((log) => `${log.time} ${log.message}`)
    .join("\n");
  try {
    await copyToClipboard(logText);
    message.success("日志已复制到剪贴板");
  } catch (err) {
    message.error("复制日志失败: " + (err?.message || "未知错误"));
  }
};

const getXianMasterResultText = () => {
  const lines = [
    `咸主检测结果：发现 ${xianMasterResult.detected} 个，忽略 ${xianMasterResult.ignored} 个，无咸主 ${xianMasterResult.withoutBoss} 个，失败 ${xianMasterResult.failed} 个`,
  ];
  if (xianMasterResult.detectedRoles.length === 0) {
    lines.push("没有检测到需要展示的咸主角色");
  } else {
    lines.push("有咸主的角色：");
    xianMasterResult.detectedRoles.forEach((item) => {
      lines.push(
        `${item.roleName || item.tokenName}（角色ID: ${item.roleId || "未知"}） -> 咸主ID: ${item.bossId}${item.bossName ? `（${item.bossName}）` : ""}`,
      );
    });
  }
  return lines.join("\n");
};

const copyXianMasterResult = async () => {
  try {
    await copyToClipboard(getXianMasterResultText());
    message.success("咸主检测结果已复制到剪贴板");
  } catch (error) {
    message.error(`复制咸主检测结果失败: ${error?.message || "未知错误"}`);
  }
};

const clearLogs = () => {
  logRing.clear();
  logVersion.value = logRing.version;
  message.success("日志已清空");
};

const waitForConnection = async (
  tokenId,
  timeout = batchSettings.connectionTimeout,
) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status === "connected") return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};

// 全局连接队列控制 - 限制并发连接数
const connectionQueue = { active: 0 };
// Role tokens are short-lived. Reuse a token refreshed during the current
// batch window, but refresh again when the window has expired.
const BATCH_TOKEN_REUSE_WINDOW_MS = 60 * 1000;
const recentBatchTokenRefreshAt = new Map();
const pendingBatchTokenRefreshes = new Map();

const waitForConnectionSlot = async () => {
  while (connectionQueue.active >= batchSettings.maxActive) {
    await new Promise((r) => setTimeout(r, 1000));
  }
  connectionQueue.active++;
};

const releaseConnectionSlot = () => {
  if (connectionQueue.active > 0) {
    connectionQueue.active--;
  }
};

/**
 * IP 级限流闸门（2026-11-09）：限流按 IP 计，任一账号撞 200350 就全局关闸，
 * 所有 worker 停止取新号；统一冷却后按 loginStaggerMs 全局错峰放行，
 * 避免「配额刚恢复又被一波 9 连登录打爆」。
 * 供 runWithBoundedConcurrency 的 beforeNext 钩子使用。
 */
const waitForIpGate = async () => {
  if (shouldStop.value) return false;
  const open = await ipRateLimitGate.waitForOpen(() => shouldStop.value);
  if (!open) return false;
  await ipRateLimitGate.nextSlot();
  return !shouldStop.value;
};

const refreshTokenUntilSuccess = async (
  tokenId,
  reason = "连接失败，开始刷新Token",
) => {
  let refreshAttempt = 0;

  while (!shouldStop.value) {
    refreshAttempt++;
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `${reason}（第${refreshAttempt}次）`,
      type: "warning",
    });

    const refreshStartedAt = Date.now();
    const refreshPromise = tokenStore.attemptTokenRefreshWithResult(
      tokenId,
      false,
      {
        ignoreCooldown: true,
        notifyFailure: true,
      },
    );
    const waitingLogTimer = setInterval(() => {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${reason}（第${refreshAttempt}次）仍未返回刷新结果，已等待 ${Math.floor((Date.now() - refreshStartedAt) / 1000)} 秒；当前批次继续保持连接槽位，等待 IP 限流/刷新流程完成`,
        type: "warning",
      });
    }, 10000);

    let result;
    try {
      result = await refreshPromise;
    } catch (error) {
      clearInterval(waitingLogTimer);
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${reason}（第${refreshAttempt}次）刷新调用异常，耗时 ${Date.now() - refreshStartedAt}ms：${getErrorDetails(error)}`,
        type: "error",
      });
      throw error;
    }
    clearInterval(waitingLogTimer);

    const elapsedMs = Date.now() - refreshStartedAt;
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `${reason}（第${refreshAttempt}次）刷新调用已返回，耗时 ${elapsedMs}ms，success=${Boolean(result?.success)}，retryable=${Boolean(result?.retryable)}，reason=${result?.reason || "无"}`,
      type: result?.success ? "success" : result?.retryable ? "warning" : "error",
    });

    if (result?.success) {
      recentBatchTokenRefreshAt.set(tokenId, Date.now());
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `Token刷新成功，准备使用最新Token重连（第${refreshAttempt}次）`,
        type: "success",
      });
      return true;
    }

    if (!result?.retryable) {
      throw new Error(`Token自动刷新失败，无法建立连接: ${result?.reason || "未知错误"}`);
    }

    // 限流重试间隔统一走可调参数（默认 20s，master 2026-11-03 口径）：
    // 正常情况下 attemptTokenRefreshWithResult 内部已吸收限流等待，这里只是兜底。
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `服务器返回可重试限流，保留当前批次槽位，${Math.round(getRateLimitRetryMs() / 1000)}秒后重试刷新：${result.reason || "未知原因"}`,
      type: "warning",
    });
    await new Promise((resolve) => setTimeout(resolve, getRateLimitRetryMs()));
  }

  throw new Error("批量任务已停止，取消Token刷新");
};

const refreshTokenBeforeBatchConnection = async (tokenId) => {
  const now = Date.now();
  const lastRefreshAt = recentBatchTokenRefreshAt.get(tokenId) || 0;
  if (now - lastRefreshAt < BATCH_TOKEN_REUSE_WINDOW_MS) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[连接诊断] ${tokenId} 最近已刷新Token，复用本轮Token（${Math.round((now - lastRefreshAt) / 1000)}秒前）`,
      type: "info",
    });
    return false;
  }

  const pendingRefresh = pendingBatchTokenRefreshes.get(tokenId);
  if (pendingRefresh) {
    await pendingRefresh;
    return true;
  }

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `[连接诊断] ${tokenId} 批量任务切换账号，先刷新短生命周期Token`,
    type: "info",
  });
  const refreshPromise = refreshTokenUntilSuccess(
    tokenId,
    "批量任务切换账号，开始刷新Token",
  ).finally(() => {
    pendingBatchTokenRefreshes.delete(tokenId);
  });
  pendingBatchTokenRefreshes.set(tokenId, refreshPromise);
  await refreshPromise;
  return true;
};

const reconnectWithLatestToken = async (tokenId, reason) => {
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `${reason}，关闭旧WSS并刷新Token后重建连接`,
    type: "warning",
  });

  await tokenStore.closeWebSocketConnection(tokenId);
  await refreshTokenBeforeBatchConnection(tokenId);
  await new Promise((resolve) =>
    setTimeout(resolve, batchSettings.reconnectDelay),
  );

  const refreshedToken = tokens.value.find((t) => t.id === tokenId);
  if (!refreshedToken) {
    throw new Error(`Token刷新后未找到账号: ${tokenId}`);
  }

  await tokenStore.createWebSocketConnection(
    tokenId,
    refreshedToken.token,
    refreshedToken.wsUrl,
    { monitorTimeout: false, autoRefresh: false },
  );

  if (!(await waitForConnection(tokenId))) {
    throw new Error("刷新Token后重建WSS失败");
  }
};

/**
 * 任务执行中「超时/断连」恢复专用：**强制刷新 Token**（跳过复用窗口）后重建 WSS。
 * 与 reconnectWithLatestToken 的区别：那个走 refreshTokenBeforeBatchConnection
 * （近期刷过就复用，适合切账号场景）；超时恢复要治的正是 stale token，
 * 同 token 重连治不好，必须拿新 token（master 2026-10-17 口径）。
 * 供任务模块（tasksAnnBoss 等）经 deps.reconnectWithFreshToken 调用。
 */
const reconnectWithFreshToken = async (tokenId, reason) => {
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `${reason}，强制刷新Token并重建WSS`,
    type: "warning",
  });

  await tokenStore.closeWebSocketConnection(tokenId);
  await refreshTokenUntilSuccess(tokenId, `${reason}，开始刷新Token`);
  await new Promise((resolve) =>
    setTimeout(resolve, batchSettings.reconnectDelay),
  );

  const refreshedToken = tokens.value.find((t) => t.id === tokenId);
  if (!refreshedToken) {
    throw new Error(`Token刷新后未找到账号: ${tokenId}`);
  }

  await tokenStore.createWebSocketConnection(
    tokenId,
    refreshedToken.token,
    refreshedToken.wsUrl,
    { monitorTimeout: false, autoRefresh: false },
  );

  if (!(await waitForConnection(tokenId))) {
    throw new Error("刷新Token后重建WSS失败");
  }
};

const sendRoleInfo = async (
  tokenId,
  params = {},
  timeout = 15000,
  operation = "获取角色信息",
) => {
  const markRecoveryError = (error) => {
    const roleInfoError =
      error instanceof Error ? error : new Error(String(error));
    roleInfoError.code = "ROLE_INFO_RECOVERY_FAILED";
    return roleInfoError;
  };
  const recoveryRetries = 2;
  let lastError;

  for (let recoveryAttempt = 0; recoveryAttempt <= recoveryRetries; recoveryAttempt++) {
    try {
      return await runWithRateLimitRetry({
        execute: () =>
          tokenStore.sendMessageWithPromise(
            tokenId,
            "role_getroleinfo",
            params,
            timeout,
          ),
        retryDelayMs: getRateLimitRetryMs(),
        maxRetries: RATE_LIMIT_MAX_RETRIES,
        onRetry: ({ retryCount }) => {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${operation}触发限流，${
              Math.round(getRateLimitRetryMs() / 1000)
            }秒后重试（第${retryCount}次）`,
            type: "warning",
          });
        },
      });
    } catch (error) {
      lastError = error;

      if (
        shouldStop.value ||
        is400340Error(error) ||
        recoveryAttempt >= recoveryRetries
      ) {
        if (shouldStop.value || is400340Error(error)) throw error;
        throw markRecoveryError(error);
      }

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${operation}失败: ${error.message}，刷新Token并重建WSS后重试（第${recoveryAttempt + 1}/${recoveryRetries}次）`,
        type: "warning",
      });

      try {
        await reconnectWithLatestToken(
          tokenId,
          `${operation}失败（第${recoveryAttempt + 1}次）`,
        );
      } catch (reconnectError) {
        lastError = reconnectError;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `刷新Token并重建WSS失败: ${reconnectError.message}`,
          type: "warning",
        });
      }
    }
  }

  throw markRecoveryError(lastError);
};

const initializeGameData = async (tokenId) => {
  const token = tokens.value.find((item) => item.id === tokenId);
  const tokenLabel = token?.name || tokenId;
  const sendInitializationCommand = (command, operation) =>
    runWithRateLimitRetry({
      execute: () =>
        tokenStore.sendMessageWithPromise(tokenId, command, {}, 5000),
      retryDelayMs: getRateLimitRetryMs(),
      maxRetries: RATE_LIMIT_MAX_RETRIES,
      onRetry: ({ retryCount }) => {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${operation}触发限流（400340或其他限流错误），${
            Math.round(getRateLimitRetryMs() / 1000)
          }秒后重试（第${retryCount}次）`,
          type: "warning",
        });
      },
    });

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `[连接诊断] ${tokenLabel} 开始初始化 role_getroleinfo/fight_startlevel`,
    type: "info",
  });
  // 🔴 会话初始化去重（2026-11-03 军团BOSS事故）：role_getroleinfo 每连接只发一次，
  //    同连接第二发必撞 200350「登录异常」→ 曾引发「关连→刷新→重连」风暴漏打 BOSS。
  //    connectionManager.initSessionData 已初始化过（打标）时直接跳过。
  if (tokenStore.isSessionInited?.(tokenId)) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[连接诊断] ${tokenLabel} 本连接已初始化过会话数据，跳过重复 role_getroleinfo（防 200350）`,
      type: "info",
    });
    return;
  }
  await sendInitializationCommand("role_getroleinfo", "初始化角色数据");

  const res = await sendInitializationCommand(
    "fight_startlevel",
    "初始化战斗数据",
  );
  if (res?.battleData?.version) {
    tokenStore.setBattleVersion(res.battleData.version);
  }
  tokenStore.markSessionInited?.(tokenId);
  addLog({
    time: new Date().toLocaleTimeString(),
    message: `[连接诊断] ${tokenLabel} 初始化完成，battleVersion=${res?.battleData?.version ?? "-"}`,
    type: "info",
  });
};

const ensureConnection = async (
  tokenId,
  maxRetries = 2,
  slotAlreadyAcquired = false,
  refreshOnInitializationFailure = true,
) => {
  const latestToken = tokens.value.find((t) => t.id === tokenId);
  if (!latestToken) {
    throw new Error(`Token not found: ${tokenId}`);
  }

  if (!slotAlreadyAcquired) {
    await waitForConnectionSlot();
  }

  const tokenWasRefreshed = await refreshTokenBeforeBatchConnection(tokenId);
  let status = tokenStore.getWebSocketStatus(tokenId);
  let connected = status === "connected";

  if (connected && tokenWasRefreshed) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[连接诊断] ${latestToken.name || tokenId} Token 已更新，关闭旧WSS后使用新Token建连`,
      type: "info",
    });
    await tokenStore.closeWebSocketConnection(tokenId);
    connected = false;
  }

  if (!connected) {
    const tokenLabel = latestToken.name || tokenId;
    const refreshedToken = tokens.value.find((t) => t.id === tokenId);
    if (!refreshedToken) {
      throw new Error(`刷新Token后未找到账号: ${tokenId}`);
    }
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[连接诊断] ${tokenLabel} 开始 WebSocket 建连 (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
      type: "info",
    });

    await tokenStore.createWebSocketConnection(
      tokenId,
      refreshedToken.token,
      refreshedToken.wsUrl,
      { monitorTimeout: false, autoRefresh: false },
    );
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[连接诊断] ${tokenLabel} createWebSocketConnection 已调用，当前状态=${tokenStore.getWebSocketStatus(tokenId)}`,
      type: "info",
    });
    connected = await waitForConnection(tokenId);

    const reconnectAttempts = Math.max(1, maxRetries);
    for (
      let reconnectAttempt = 1;
      !connected && reconnectAttempt <= reconnectAttempts;
      reconnectAttempt++
    ) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `[连接诊断] ${tokenLabel} WebSocket ${batchSettings.connectionTimeout}ms 内未进入 connected，最终状态=${tokenStore.getWebSocketStatus(tokenId)}；先刷新Token再重连（第${reconnectAttempt}/${reconnectAttempts}次）`,
        type: "warning",
      });

      await tokenStore.closeWebSocketConnection(tokenId);
      await refreshTokenBeforeBatchConnection(tokenId);
      await new Promise((r) => setTimeout(r, batchSettings.reconnectDelay));

      const refreshedToken = tokens.value.find((t) => t.id === tokenId);
      if (!refreshedToken) {
        throw new Error(`Token刷新后未找到账号: ${tokenId}`);
      }

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `[连接诊断] ${tokenLabel} 使用最新Token重连（第${reconnectAttempt}/${reconnectAttempts}次）`,
        type: "info",
      });

      await tokenStore.createWebSocketConnection(
        tokenId,
        refreshedToken.token,
        refreshedToken.wsUrl,
        { monitorTimeout: false, autoRefresh: false },
      );

      connected = await waitForConnection(tokenId);

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `[连接诊断] ${tokenLabel} 重连等待结束，connected=${connected}，最终状态=${tokenStore.getWebSocketStatus(tokenId)}`,
        type: connected ? "info" : "warning",
      });

      if (!connected) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `Token刷新后重连仍超时，将再次刷新Token（第${reconnectAttempt}/${reconnectAttempts}次）`,
          type: "warning",
        });
      }
    }

    if (!connected) {
      throw new Error("连接失败 (重试后仍超时)");
    }
  }

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `[连接诊断] ${latestToken.name || tokenId} WebSocket 已连接，开始初始化，status=${tokenStore.getWebSocketStatus(tokenId)}`,
    type: "info",
  });

  // 连接成功，槽位保持占用，直到任务完成后手动释放

  try {
    await initializeGameData(tokenId);
  } catch (initializationError) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `初始化数据失败: ${initializationError.message}`,
      type: "warning",
    });

    if (
      !refreshOnInitializationFailure ||
      shouldStop.value
    ) {
      throw initializationError;
    }

    let lastInitializationError = initializationError;
    const initializationRetries = Math.max(1, maxRetries);

    for (
      let initializationRetry = 1;
      initializationRetry <= initializationRetries && !shouldStop.value;
      initializationRetry++
    ) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `初始化失败，刷新Token后重连重试（第${initializationRetry}/${initializationRetries}次）`,
        type: "warning",
      });

      await tokenStore.closeWebSocketConnection(tokenId);
      await refreshTokenBeforeBatchConnection(tokenId);
      await new Promise((resolve) =>
        setTimeout(resolve, batchSettings.reconnectDelay),
      );

      try {
        await ensureConnection(tokenId, maxRetries, true, false);
        return true;
      } catch (retryError) {
        lastInitializationError = retryError;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `刷新Token后初始化仍失败: ${retryError.message}`,
          type: "warning",
        });
      }
    }

    throw lastInitializationError;
  }

  return true;
};

// 金鱼限流已统一到 tokenStore 的全局 400340 控制器（弹窗 + 每 5 秒自动重试 + 成功自关），
// 不再需要单独的 onRateLimitPause 弹框钩子。

// 2026-09-29 master 口径：连接失败类（无响应/断连/断网）都应重试而非判死账号
// —— 批量跑批时频繁切换 IP，断网是常态。全站批量任务的发送统一走这一层
// （独立按钮/金鱼/自由模板都经 createTaskDeps().tokenStore）。
// · 发送前失败（WebSocket未连接/连接已关闭，帧未发出）→ 重建连接 → 3 次 × 5 秒；
// · 请求超时（帧可能已执行）→ 重建连接 → 1 次 × 3 秒；
// · 限流 400340 由 tokenStore 统一控制器内部自愈，不经过这里。
const guardedTokenStore = wrapTokenStoreWithConnectionRetry(tokenStore, {
  shouldStop: () => shouldStop.value,
  reconnect: async (tokenId) => {
    const base64Token = gameTokens.value.find((item) => item.id === tokenId)
      ?.token;
    if (!base64Token) return;
    // createWebSocketConnection 内部会先优雅关闭旧连接，自带连接锁防竞态
    await tokenStore.createWebSocketConnection(tokenId, base64Token);
  },
  onRetry: ({ tokenId, cmd, offline, retryCount, maxRetries }) => {
    const token = tokens.value.find((item) => item.id === tokenId);
    const reason = offline ? "连接断开" : "请求超时";
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `⏱️ ${token?.name || tokenId} ${cmd} ${reason}，自动重试（${retryCount}/${maxRetries}）`,
      type: "warning",
    });
  },
});

const createTaskDeps = () => ({
  selectedTokens,
  tokens,
  tokenStatus,
  isRunning,
  shouldStop,
  waitForConnectionSlot,
  ensureConnection,
  releaseConnectionSlot,
  connectionQueue,
  batchSettings,
  tokenStore: guardedTokenStore,
  sendRoleInfo,
  // 任务执行中「超时/断连」恢复：强制刷新 Token + 重建 WSS（master 2026-10-17 口径：
  // 超时重试不是固定次数重发，而是刷新 token 后重试——同 token 重连治不好 stale token）
  reconnectWithFreshToken,
  addLog,
  message,
  currentRunningTokenId,
  batchResult,
  showBatchResultModal,
  xianMasterResult,
  showXianMasterResultModal,
  // 延迟配置
  delayConfig: {
    command: batchSettings.commandDelay,
    task: batchSettings.taskDelay,
    action: batchSettings.actionDelay,
    battle: batchSettings.battleDelay,
    long: batchSettings.longDelay,
    retry: getRateLimitRetryMs(),
  },
  // 其他特定依赖
  logs,
  logContainer,
  autoScrollLog,
  nextTick,
  // 设置相关
  currentSettings,
  helperSettings,
  weirdTowerMaxClimb,
  // 自动洗练标签页配置
  autoRefineHeroId,
  autoRefineAttrId,
  autoRefineAttrValue,
  autoRefineFrameDelay,
  // 功法赠送相关
  recipientIdInput,
  recipientInfo,
  securityPassword,
  giftQuantity,
  // 竞技场相关辅助函数
  pickArenaTargetId,
  getTodayStartSec,
  isTodayAvailable,
  calculateMonthProgress,
  // 营地挑战计划确认弹框
  confirmCampPlan,
  // 配置加载函数
  loadSettings,
});

// 初始化任务模块
const tasksHangUp = createTasksHangUp(createTaskDeps());
const {
  claimHangUpRewards,
  batchAddHangUpTime,
  batchStudy,
  batchclubsign,
  batchWarGuessCheer,
} = tasksHangUp;

const tasksXianMaster = createTasksXianMaster(createTaskDeps());
const { detectXianMasters } = tasksXianMaster;

// 自动洗练（批量页「自动洗练」标签页；账号顺序执行，不进 Promise.all）
const tasksAutoRefine = createTasksAutoRefine(createTaskDeps());
const { autoRefine } = tasksAutoRefine;

// 盐场「赛季淘汰赛助威」（天工投票，2026-10-15 抓包实证）
const tasksSeasonOutCheer = createTasksSeasonOutCheer(createTaskDeps());
const { batchSeasonOutCheer } = tasksSeasonOutCheer;

// 周年庆每日奖励（临时活动，2026-10-16 抓包实证，actId 2610169 / 5 个奖励）
const tasksAnnDaily = createTasksAnnDaily(createTaskDeps());
const { batchAnnDailyClaim } = tasksAnnDaily;

// 周年庆一次性奖励 + 每日签到助力 + 闯关打BOSS（临时活动，2026-10-17 抓包实证，
// actId 2610167 / celebrate / towers actId 2610163，见 local-data/anniversary/）
const tasksAnnBoss = createTasksAnnBoss(createTaskDeps());
const {
  batchAnnOneTimeReward,
  batchAnnCelebrateClaim,
  batchAnnBossFight,
  batchAnnLotteryDraw,
} = tasksAnnBoss;

// 周年庆每周奖励（临时活动，2026-10-29 抓包实证：战令 2610169 周任务 + 拼图 2610168
// 「放入胶卷」合并为一键，见 local-data/anniversary/xyzw_1029.pcap）
const tasksAnnWeek = createTasksAnnWeek(createTaskDeps());
const { batchAnnWeekReward } = tasksAnnWeek;

// 有凤来仪（临时活动，2026-11-13 抓包实证，见 local-data/youfenglaiyi/）
// 一键全套：签到/礼包 → 战令任务 → 等级奖励 → 累计抽奖奖 → 抽奖抽干（多轮闭环）
const tasksYoufengLaiyi = createTasksYoufengLaiyi(createTaskDeps());
const { batchYoufengAll } = tasksYoufengLaiyi;

// 有凤来仪·收尾（临时活动，2026-11-19 抓包实证）：
// 累计奖72~82/抽奖抽干/战令151/兑换A+B；不含打关卡（需手动）。原一键全套保持不动。
const tasksYoufengFinish = createTasksYoufengFinish(createTaskDeps());
const { batchYoufengFinish } = tasksYoufengFinish;

const tasksRedeemCode = createTasksRedeemCode(createTaskDeps());
const { batchRedeemCodes } = tasksRedeemCode;

// 兑换码输入（持久化：换页面/刷新不丢，方便多账号分批兑同一批码）
const REDEEM_CODES_STORAGE_KEY = "redeemCodesInput";
const loadRedeemCodesInput = () => {
  try {
    return localStorage.getItem(REDEEM_CODES_STORAGE_KEY) || "";
  } catch {
    return "";
  }
};
const redeemCodesInput = ref(loadRedeemCodesInput());
watch(
  redeemCodesInput,
  (val) => {
    try {
      localStorage.setItem(REDEEM_CODES_STORAGE_KEY, val ?? "");
    } catch {
      /* localStorage 不可用时静默降级为内存态 */
    }
  },
  { deep: true },
);
const onBatchRedeemCodes = () => batchRedeemCodes(redeemCodesInput.value);

const tasksBottle = createTasksBottle(createTaskDeps());
const { resetBottles, batchlingguanzi } = tasksBottle;

const tasksTower = createTasksTower(createTaskDeps());
const {
  climbTower,
  climbWeirdTower,
  batchClaimFreeEnergy,
  skinChallenge,
  batchUseItems,
  batchMergeItems,
  batchSmartItemHandling,
} = tasksTower;

const tasksItem = createTasksItem(createTaskDeps());
const {
  batchOpenBox,
  batchSmartOpenBox,
  batchOpenBoxByPoints,
  batchClaimBoxPointReward,
  batchFish,
  batchRecruit,
  batchHeroUpgrade,
  batchBookUpgrade,
  batchClaimStarRewards,
  batchResourceUpgradeChain,
  batchClearItems,
  batchClaimPeachTasks,
  batchGenieSweep,
  batchFishAutoMerge,
} = tasksItem;

const tasksDungeon = createTasksDungeon(createTaskDeps());
const { batchbaoku13, batchbaoku45, batchmengjing, batchBuyDreamItems } =
  tasksDungeon;

const tasksArena = createTasksArena(createTaskDeps());
const {
  batcharenafight,
  batchTopUpFish,
  batchTopUpArena,
  batchSmartTopUpFish,
  batchSmartTopUpArena,
} = tasksArena;

const tasksStore = createTasksStore(createTaskDeps());
const {
  legion_storebuygoods,
  legionStoreBuySkinCoins,
  activityBuyRecruitWeekReward,
  activityClaimBoxWeekFreeRewards,
  activityClaimBoxWeekMilestoneRewards,
  activityBuyBlackMarketWeek,
  fetchBlackMarketGoods,
  store_purchase,
  collection_claimfreereward,
} = tasksStore;

// 黑市周商品选择弹窗
const showBlackMarketModal = ref(false);
const blackMarketLoading = ref(false);
const blackMarketPreviewToken = ref("");
const blackMarketGoods = ref([]);
const blackMarketSelectedKeys = ref([]);

const blackMarketGoodsGroups = computed(() => {
  const labelMap = { 9: "江湖黑市", 5: "金砖回馈商店" };
  const groups = [];
  for (const activityId of [9, 5]) {
    const items = blackMarketGoods.value.filter(
      (g) => g.activityId === activityId,
    );
    if (items.length > 0) {
      groups.push({
        activityId,
        label: labelMap[activityId] || `活动 ${activityId}`,
        items,
      });
    }
  }
  return groups;
});

const openBlackMarketModal = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择账号");
    return;
  }
  showBlackMarketModal.value = true;
  blackMarketLoading.value = true;
  blackMarketGoods.value = [];
  blackMarketSelectedKeys.value = [];
  try {
    const { previewTokenName, goods } = await fetchBlackMarketGoods();
    blackMarketPreviewToken.value = previewTokenName;
    blackMarketGoods.value = goods;
    // 默认勾选 = 免费件 + master 常买组合（见面礼/惊喜礼/中级包/顶级鱼竿包）
    blackMarketSelectedKeys.value = resolveDefaultBlackMarketKeys(goods);
  } catch (error) {
    message.error(`获取商品列表失败: ${error?.message || String(error)}`);
    showBlackMarketModal.value = false;
  } finally {
    blackMarketLoading.value = false;
  }
};

const toggleBlackMarketGoods = (key, checked) => {
  if (checked) {
    if (!blackMarketSelectedKeys.value.includes(key)) {
      blackMarketSelectedKeys.value.push(key);
    }
  } else {
    blackMarketSelectedKeys.value = blackMarketSelectedKeys.value.filter(
      (k) => k !== key,
    );
  }
};

const selectAllBlackMarketGoods = () => {
  blackMarketSelectedKeys.value = blackMarketGoods.value
    .filter((g) => !g.soldOut)
    .map((g) => g.key);
};

const clearBlackMarketSelection = () => {
  blackMarketSelectedKeys.value = [];
};

const confirmBlackMarketPurchase = () => {
  if (blackMarketSelectedKeys.value.length === 0) {
    message.warning("请至少勾选一件商品");
    return;
  }
  showBlackMarketModal.value = false;
  activityBuyBlackMarketWeek([...blackMarketSelectedKeys.value]);
};

// 自由模板：黑市周商品清单编辑
const blackMarketEditorGoods = ref([]);
const blackMarketEditorLoading = ref(false);

const blackMarketEditorGroups = computed(() => {
  const labelMap = { 9: "江湖黑市", 5: "金砖回馈商店" };
  const groups = [];
  for (const activityId of [9, 5]) {
    const items = blackMarketEditorGoods.value.filter(
      (g) => g.activityId === activityId,
    );
    if (items.length > 0) {
      groups.push({
        activityId,
        label: labelMap[activityId] || `活动 ${activityId}`,
        items,
      });
    }
  }
  return groups;
});

const fetchBlackMarketEditorGoods = async () => {
  if (selectedTokens.value.length === 0) {
    message.warning("请先在账号列表勾选至少一个账号（用于拉取商品清单）");
    return;
  }
  blackMarketEditorLoading.value = true;
  try {
    const { goods } = await fetchBlackMarketGoods();
    blackMarketEditorGoods.value = goods;
    // 清单为空时填入默认组合（免费件 + 常买 4 件付费）；已有勾选不覆盖
    if (
      !(
        Array.isArray(flexibleTemplateSettings.blackMarketGoodsKeys) &&
        flexibleTemplateSettings.blackMarketGoodsKeys.length > 0
      )
    ) {
      flexibleTemplateSettings.blackMarketGoodsKeys =
        resolveDefaultBlackMarketKeys(goods);
    }
    message.success(
      `已拉取 ${goods.length} 件商品，默认勾选免费件与常买组合，请确认后保存`,
    );
  } catch (error) {
    message.error(`获取商品列表失败: ${error?.message || String(error)}`);
  } finally {
    blackMarketEditorLoading.value = false;
  }
};

const selectAllBlackMarketEditorGoods = () => {
  flexibleTemplateSettings.blackMarketGoodsKeys = blackMarketEditorGoods.value
    .filter((g) => !g.soldOut)
    .map((g) => g.key);
};

const clearBlackMarketEditorSelection = () => {
  flexibleTemplateSettings.blackMarketGoodsKeys = [];
};

// 勾选变化时同步商品名快照（供不拉取数据时展示已保存的清单）
watch(
  () => flexibleTemplateSettings.blackMarketGoodsKeys,
  (keys) => {
    const map = new Map(
      blackMarketEditorGoods.value.map((g) => [g.key, g.title]),
    );
    flexibleTemplateSettings.blackMarketGoodsTitles = (keys || []).map(
      (k) => map.get(k) || k,
    );
  },
  { deep: true },
);

const tasksLegacy = createTasksLegacy(createTaskDeps());
const {
  batchLegacyClaim,
  batchLegacyStartHangUp,
  batchLegacyGiftSendEnhanced,
} = tasksLegacy;

const tasksFootball = createTasksFootball(createTaskDeps());
const { batchFootballBet } = tasksFootball;

const tasksCampChallenge = createTasksCampChallengeStrategy(createTaskDeps());
const {
  batchCampChallenge,
  batchCampChallengePet,
  batchCampClaimTasks,
  batchCampDiagnose,
} = tasksCampChallenge;

// 金鱼（秋季活动）：投道具，协议见 local-data/goldenfish 抓包
const goldenfishCount = ref(1);
const tasksGoldenfish = createTasksGoldenfish(createTaskDeps());
const {
  goldenfishUseItem,
  goldenfishSetShopList,
  detectGoldenfishAccounts,
  goldenfishConsumeAll,
  goldenfishRecruit,
  goldenfishBoxes,
  goldenfishFish,
  goldenfishClaimProgressRewards,
  goldenfishFinish,
  getGoldenfishFinishOutcomes,
} = tasksGoldenfish;

// 周一白玉 / 预约比赛：两个命令都不需要额外参数
// （白玉的「每周一」闸门在服务端，预约的目标房由服务端认定）
const tasksWhiteJadePkroom = createTasksWhiteJadePkroom(createTaskDeps());
const { claimMondayWhiteJade, appointPkRoomForGoldBrick } =
  tasksWhiteJadePkroom;

// 检测金鱼号：例外（排除）server id + 上次检测结果
const GOLDENFISH_EXCLUDE_SERVERS_KEY = "goldenfishExcludeServers";
const loadGoldenfishExcludeServers = () => {
  try {
    const saved = localStorage.getItem(GOLDENFISH_EXCLUDE_SERVERS_KEY);
    if (saved === null) return DEFAULT_GOLDENFISH_EXCLUDE_SERVERS;
    return saved;
  } catch {
    return DEFAULT_GOLDENFISH_EXCLUDE_SERVERS;
  }
};
const goldenfishExcludeServers = ref(loadGoldenfishExcludeServers());
watch(goldenfishExcludeServers, (val) => {
  try {
    localStorage.setItem(GOLDENFISH_EXCLUDE_SERVERS_KEY, val ?? "");
  } catch {
    /* 存储不可用时静默：仅影响下次记忆 */
  }
});

const goldenfishDetectSummary = ref(null);
const runDetectGoldenfishAccounts = async () => {
  const result = await detectGoldenfishAccounts({
    excludeServers: goldenfishExcludeServers.value,
  });
  if (!result) return;
  goldenfishDetectSummary.value = {
    qualified: result.qualified.length,
    unqualified: result.unqualified.length,
    excluded: result.excluded.length,
    failed: result.failed.length,
    groupSize: result.groupSize,
    qualifiedNames: result.qualified.map((row) =>
      row.serverId ? `${row.tokenName}（${row.serverId}服）` : row.tokenName,
    ),
  };
};

// 金鱼商店购物列表（「金鱼模式」预设；09-25 抓包 store_setpurchase 验证，详见 docs/goldenfish-autumn-protocol.md）
const GOLDENFISH_SHOP_STORAGE_KEY = "goldenfishShopSettings";
const GOLDENFISH_SHOP_DEFAULT_CNT = 15; // 09-25 master 抓包提交值

const loadGoldenfishShopSettings = () => {
  const defaults = {
    items: GOLDENFISH_SHOP_DEFAULTS.map((it) => ({ ...it })),
    purchaseCnt: GOLDENFISH_SHOP_DEFAULT_CNT,
  };
  try {
    const raw = localStorage.getItem(GOLDENFISH_SHOP_STORAGE_KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    // 兼容两代存档：旧版直接存数组（无刷新次数），新版 { items, purchaseCnt }
    const savedItems = Array.isArray(saved) ? saved : saved?.items;
    const savedCnt = Number(Array.isArray(saved) ? NaN : saved?.purchaseCnt);
    if (!Array.isArray(savedItems)) return defaults;
    // 按 itemId 合并：存档缺项/多項一律以内置 5 项为准，只回填折扣与启用
    const items = defaults.items.map((def) => {
      const hit = savedItems.find((it) => Number(it?.itemId) === def.itemId);
      if (!hit) return { ...def };
      const discount = Number(hit.discount);
      return {
        ...def,
        discount:
          Number.isFinite(discount) && discount >= 1 && discount <= 10
            ? Math.floor(discount)
            : def.discount,
        enabled: hit.enabled !== false,
      };
    });
    const purchaseCnt =
      Number.isInteger(savedCnt) && savedCnt >= 1
        ? savedCnt
        : GOLDENFISH_SHOP_DEFAULT_CNT;
    return { items, purchaseCnt };
  } catch {
    return defaults;
  }
};

const goldenfishShopSettings = ref(loadGoldenfishShopSettings());
const goldenfishShopItems = computed(() => goldenfishShopSettings.value.items);

watch(
  goldenfishShopSettings,
  (val) => {
    try {
      localStorage.setItem(GOLDENFISH_SHOP_STORAGE_KEY, JSON.stringify(val));
    } catch {
      /* 存储不可用时静默：仅影响下次记忆 */
    }
  },
  { deep: true },
);

const applyGoldenfishShopList = () =>
  goldenfishSetShopList({
    items: goldenfishShopSettings.value.items.map((it) => ({ ...it })),
    purchaseCnt: goldenfishShopSettings.value.purchaseCnt,
  });

const resetGoldenfishShopDefaults = () => {
  goldenfishShopSettings.value = {
    items: GOLDENFISH_SHOP_DEFAULTS.map((it) => ({ ...it })),
    purchaseCnt: GOLDENFISH_SHOP_DEFAULT_CNT,
  };
  message.success("已恢复金鱼模式默认购物列表");
};

// 金鱼消耗任务（第一步「初步消耗」，2026-09-26）：招募 3900 / 宝箱 99000 / 钓鱼(黄金竿) 1140。
// 纯逻辑 src/utils/goldenfishConsumePlan.js；活动累积进度来自 activity_get →
// body.activity.commonActivityInfo[<活动ID>].task（2026-09-28 阶段 B 已接入）。
const GOLDENFISH_CONSUME_STORAGE_KEY = "goldenfishConsumeSettings";
/**
 * 旧默认值迁移：钓鱼目标曾误写 1150，实际应为 **1140**（给 10 月留 160 次额度）。
 * localStorage 会覆盖代码默认值 → 存档里等于旧默认的字段一律丢弃，让新默认生效。
 */
const LEGACY_GOLDENFISH_CONSUME_DEFAULTS = { fishTarget: 1150 };
const loadGoldenfishConsumeSettings = () => {
  const fallback = { ...GOLDENFISH_CONSUME_DEFAULTS };
  try {
    const raw = localStorage.getItem(GOLDENFISH_CONSUME_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    for (const key of Object.keys(LEGACY_GOLDENFISH_CONSUME_DEFAULTS)) {
      if (parsed?.[key] === LEGACY_GOLDENFISH_CONSUME_DEFAULTS[key]) delete parsed[key];
    }
    // Number(null)===0 陷阱：非法/缺失值一律回退默认（显式判）
    const num = (v, d) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
    };
    return {
      recruitTarget: num(parsed?.recruitTarget, fallback.recruitTarget),
      boxTarget: num(parsed?.boxTarget, fallback.boxTarget),
      fishTarget: num(parsed?.fishTarget, fallback.fishTarget),
    };
  } catch {
    return fallback;
  }
};
const goldenfishConsumeSettings = ref(loadGoldenfishConsumeSettings());
watch(
  goldenfishConsumeSettings,
  (val) => {
    try {
      localStorage.setItem(GOLDENFISH_CONSUME_STORAGE_KEY, JSON.stringify(val));
    } catch {
      /* 忽略持久化失败 */
    }
  },
  { deep: true },
);
const goldenfishConsumeConfig = () => ({
  recruitTarget: goldenfishConsumeSettings.value.recruitTarget,
  boxTarget: goldenfishConsumeSettings.value.boxTarget,
  fishTarget: goldenfishConsumeSettings.value.fishTarget,
});
const runGoldenfishConsumeAll = () =>
  goldenfishConsumeAll(goldenfishConsumeConfig());
const runGoldenfishRecruit = () => goldenfishRecruit(goldenfishConsumeConfig());
const runGoldenfishBoxes = () => goldenfishBoxes(goldenfishConsumeConfig());
const runGoldenfishFish = () => goldenfishFish(goldenfishConsumeConfig());
// 进度奖独立入口：排查/实验 F 测试用（activity_claimtaskreward 会话资格验证，
// 见 docs/goldenfish-claim-session-gap-analysis.md）；config 传消费目标仅保持签名统一，本步骤不读
const runGoldenfishClaimProgressRewards = () =>
  goldenfishClaimProgressRewards(goldenfishConsumeConfig());

/**
 * 金鱼收尾（第 1~16 步，master 2026-10-01 口径）：
 * ①宝箱10万 → ②招募4000 → ③领进度奖 → ④开5287 → ⑤买竿推到金砖42万 → ⑥钓鱼1300
 * → ⑦领进度奖 → ⑧开5287 → ⑨~⑪算 r/m 并求解 x,y → ⑫执行 x 轮钓鱼 + y 轮金砖
 * （每轮后补 ⑬领奖+⑭开包，**达成即停**）→ ⑮判定 → ⑯失败清单弹窗 + 下载
 */
const showGoldenfishFinishModal = ref(false);
const goldenfishFinishSummary = ref(null);
const runGoldenfishFinish = async () => {
  await goldenfishFinish(goldenfishConsumeConfig());
  goldenfishFinishSummary.value = summarizeFinishResults(getGoldenfishFinishOutcomes());
  showGoldenfishFinishModal.value = true;
};
const downloadGoldenfishFinishReport = () => {
  const text = goldenfishFinishSummary.value?.text || "";
  if (!text) return;
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `金鱼收尾失败清单_${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const createFlexibleTaskHandlers = (deps) => ({
  ...createTasksHangUp(deps),
  ...createTasksBottle(deps),
  ...createTasksTower(deps),
  ...createTasksItem(deps),
  ...createTasksDungeon(deps),
  ...createTasksArena(deps),
  ...createTasksStore(deps),
  ...createTasksLegacy(deps),
  ...createTasksFootball(deps),
  ...createTasksCampChallengeStrategy(deps),
  // 盐场「赛季淘汰赛助威」（临时活动分组，2026-10-15 接入）
  ...createTasksSeasonOutCheer(deps),
  // 周年庆每日奖励（临时活动分组，2026-10-16 接入）
  ...createTasksAnnDaily(deps),
  // 周年庆一次性奖励 + 每日签到助力 + 闯关打BOSS（临时活动分组，2026-10-17 接入）
  ...createTasksAnnBoss(deps),
  // 周年庆周任务奖励 + 拼图兑换（临时活动分组，2026-10-22 接入）
  ...createTasksAnnWeek(deps),
  // 有凤来仪（临时活动分组，2026-11-13 接入）
  ...createTasksYoufengLaiyi(deps),
  // 有凤来仪·收尾（2026-11-19 接入，与原一键全套并存）
  ...createTasksYoufengFinish(deps),
  // 批量兑换码（2026-10-17 接入；不进 flexibleTaskGroups，仅页面手动入口）
  ...createTasksRedeemCode(deps),
  // 逍遥津已于 2026-09-26 活动结束后下线（UI 已摘除；源码与测试保留在
  // utils/batch/tasksXiaoyaojin.js + utils/xiaoyaojinPlan.js，下期接回只需恢复接线）
  ...createTasksGoldenfish(deps),
  ...createTasksWhiteJadePkroom(deps),
  // 自动洗练：登记 handler 但自由模板运行时恒跳过（顺序执行语义，见下方原因）
  ...createTasksAutoRefine(deps),
});

const getFlexibleTaskUnavailableReason = (taskId, settings) => {
  // 自动洗练必须账号间顺序执行、且依赖标签页里的武将/属性/百分比配置；
  // 自由模板是有界并发调度，语义冲突 → 一律跳过，只在「自动洗练」标签页执行。
  if (taskId === "autoRefine") {
    return "请在「自动洗练」标签页单独执行（该任务需顺序执行且需指定武将与属性）";
  }
  if (
    ["batchbaoku13", "batchbaoku45"].includes(taskId) &&
    !isbaokuActivityOpen.value
  ) {
    return "不在宝库开放时间";
  }
  if (
    ["batchmengjing", "batchBuyDreamItems"].includes(taskId) &&
    !ismengjingActivityOpen.value
  ) {
    return "不在梦境开放时间";
  }
  if (
    ["batchTopUpArena", "batchSmartTopUpArena", "batcharenafight"].includes(
      taskId,
    ) &&
    !isarenaActivityOpen.value
  ) {
    return "不在竞技场开放时间";
  }
  if (
    [
      "climbWeirdTower",
      "batchUseItems",
      "batchMergeItems",
      "batchSmartItemHandling",
      "batchClaimFreeEnergy",
    ].includes(taskId) &&
    !isWeirdTowerActivityOpen.value
  ) {
    return "不在怪异塔开放时间";
  }
  if (taskId === "batchWarGuessCheer" && !isWarGuessActivityOpen.value) {
    return warGuessActivityTip.value;
  }
  // 赛季淘汰赛助威：不做本地时间闸门（客户端拿不到赛程配置），
  // 活跃度/窗口一律以服务端为准；缺俱乐部ID时在模板校验里拦。
  if (taskId === "batchSeasonOutCheer") {
    return "";
  }
  if (
    taskId === "activityBuyBlackMarketWeek" &&
    !(
      Array.isArray(settings.blackMarketGoodsKeys) &&
      settings.blackMarketGoodsKeys.length > 0
    )
  ) {
    return "未配置黑市周商品清单（编辑模板时勾选商品），不默认全买";
  }
  return "";
};

const getFlexibleTemplateValidationError = (template) => {
  if (
    template.selectedTasks.includes("batchLegacyGiftSendEnhanced") &&
    !template.settings.legacyRecipientId
  ) {
    return "自由模板缺少功法残卷接收者ID";
  }
  if (
    template.selectedTasks.includes("batchLegacyGiftSendEnhanced") &&
    !batchSettings.password
  ) {
    return "请先在批量设置中配置功法赠送安全密码";
  }
  if (
    template.selectedTasks.includes("batchWarGuessCheer") &&
    !template.settings.warGuessLegionId
  ) {
    return "自由模板缺少月赛助威俱乐部ID";
  }
  if (
    template.selectedTasks.includes("batchSeasonOutCheer") &&
    !template.settings.seasonOutCheerLegionId
  ) {
    return "自由模板缺少淘汰赛助威俱乐部ID";
  }
  if (
    template.selectedTasks.includes("activityBuyBlackMarketWeek") &&
    !(
      Array.isArray(template.settings.blackMarketGoodsKeys) &&
      template.settings.blackMarketGoodsKeys.length > 0
    )
  ) {
    return "自由模板缺少黑市周商品清单（编辑模板时勾选要购买的商品）";
  }
  return "";
};

const createFlexibleTokenStore = () =>
  new Proxy(guardedTokenStore, {
    get(target, property, receiver) {
      if (property === "closeWebSocketConnection") {
        return async () => {};
      }

      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

const createFlexibleMessage = () =>
  new Proxy(message, {
    get(target, property, receiver) {
      if (property === "success") return () => {};
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

const createFlexibleTaskDeps = (
  template,
  tokenIds,
  taskStatus,
  coordinator,
  sharedTokenStore,
) => {
  const settings = template.settings;
  const addFlexibleTaskLog = (log) => {
    if (
      log?.message?.includes("连接已关闭") ||
      log?.message?.includes("任务槽位已释放")
    ) {
      return;
    }
    addLog(log);
  };
  const loadFlexibleTokenSettings = (tokenId) => ({
    ...loadSettings(tokenId),
    towerFormation: settings.towerFormation,
    bossFormation: settings.bossFormation,
    bossTimes: settings.bossTimes,
    skinChallengeTargets: [...settings.skinChallengeTargets],
  });
  const localBatchSettings = {
    ...batchSettings,
    boxCount: settings.boxCount,
    fishCount: settings.fishCount,
    recruitCount: settings.recruitCount,
    defaultBoxType: settings.boxType,
    defaultFishType: settings.fishType,
    targetBoxPoints: settings.targetBoxPoints,
    receiverId: settings.legacyRecipientId,
    giftQuantity: settings.legacyGiftQuantity,
  };

  return {
    ...createTaskDeps(),
    selectedTokens: ref([...tokenIds]),
    tokenStatus: taskStatus,
    isRunning: ref(false),
    waitForConnectionSlot: async () => {},
    ensureConnection: coordinator.ensureConnection,
    releaseConnectionSlot: () => {},
    batchSettings: localBatchSettings,
    tokenStore: sharedTokenStore,
    addLog: addFlexibleTaskLog,
    message: createFlexibleMessage(),
    currentRunningTokenId: ref(null),
    batchResult: reactive({
      completedCount: 0,
      totalCount: tokenIds.length,
      failedTokenIds: [],
    }),
    showBatchResultModal: ref(false),
    loadSettings: loadFlexibleTokenSettings,
    currentSettings: reactive({
      ...currentSettings,
      towerFormation: settings.towerFormation,
      bossFormation: settings.bossFormation,
      bossTimes: settings.bossTimes,
      skinChallengeTargets: [...settings.skinChallengeTargets],
    }),
    helperSettings: reactive({
      boxType: settings.boxType,
      fishType: settings.fishType,
      count: settings.boxCount,
      targetPoints: settings.targetBoxPoints,
    }),
    weirdTowerMaxClimb: ref(settings.weirdTowerMaxClimb),
    recipientIdInput: ref(settings.legacyRecipientId),
    recipientInfo: ref(null),
    securityPassword: ref(batchSettings.password),
    giftQuantity: ref(settings.legacyGiftQuantity),
  };
};

const runFlexibleBatchTask = async (
  task,
  template,
  tokenIds,
  coordinator,
  sharedTokenStore,
) => {
  const taskStatus = ref({});
  const deps = createFlexibleTaskDeps(
    template,
    tokenIds,
    taskStatus,
    coordinator,
    sharedTokenStore,
  );
  const handler = createFlexibleTaskHandlers(deps)[task.handler];
  if (typeof handler !== "function") {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[自由模板] 任务函数不存在: ${task.handler}`,
      type: "error",
    });
    return [...tokenIds];
  }

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `[自由模板] 开始并行任务: ${task.label}`,
    type: "info",
  });

  try {
    if (task.handler === "batchFootballBet") {
      await handler(template.settings.footballPick);
    } else if (task.handler === "batchWarGuessCheer") {
      await handler(
        template.settings.warGuessLegionId,
        template.settings.warGuessCoin,
      );
    } else if (task.handler === "batchSeasonOutCheer") {
      await handler(template.settings.seasonOutCheerLegionId);
    } else if (task.handler === "activityBuyBlackMarketWeek") {
      // 自由模板：按模板里勾选的商品清单购买（无清单的任务已在入口被跳过）
      await handler([...(template.settings.blackMarketGoodsKeys || [])]);
    } else if (task.scheduledArgument) {
      await handler(true);
    } else {
      await handler();
    }
  } catch (error) {
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `[自由模板] ${task.label} 异常: ${getErrorDetails(error)}`,
      type: "error",
    });

    return tokenIds.filter(
      (tokenId) => taskStatus.value[tokenId] !== "completed",
    );
  }

  return tokenIds.filter((tokenId) => taskStatus.value[tokenId] === "failed");
};

const runFlexibleDailyTasks = async (
  template,
  dailyTaskIds,
  tokenIds,
  coordinator,
) => {
  const failedTokenIds = [];

  await Promise.all(
    tokenIds.map(async (tokenId) => {
      const token = tokens.value.find((item) => item.id === tokenId);
      try {
        await coordinator.ensureConnection(tokenId);
        const runner = new DailyTaskRunner(tokenStore, {
          commandDelay: batchSettings.commandDelay,
          taskDelay: batchSettings.taskDelay,
        });
        const result = await runner.run(
          tokenId,
          {
            onLog: (log) => addLog(log),
            shouldStop: () => shouldStop.value,
            maxWebSocketReconnectRetries: 2,
            onWebSocketReconnect: async () => {
              await tokenStore.closeWebSocketConnection(tokenId);
              await ensureConnection(tokenId, 2, true, true);
            },
          },
          {
            ...loadSettings(tokenId),
            arenaFormation: batchSettings.arenaFormation,
            smartArenaMode: batchSettings.smartArenaMode,
            towerFormation: template.settings.towerFormation,
            bossFormation: template.settings.bossFormation,
            bossTimes: template.settings.bossTimes,
            skinChallengeTargets: [...template.settings.skinChallengeTargets],
            claimBottle: true,
            payRecruit: true,
            openBox: true,
            arenaEnable: true,
            claimHangUp: true,
            claimEmail: true,
            blackMarketPurchase: true,
            freeGachaEnable: true,
            selectedTaskIds: dailyTaskIds,
          },
        );

        if (!result.success) failedTokenIds.push(tokenId);
      } catch (error) {
        failedTokenIds.push(tokenId);
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `[自由模板] ${token?.name || tokenId} 完整日常任务失败: ${getErrorDetails(error)}`,
          type: "error",
        });
      }
    }),
  );

  return failedTokenIds;
};

const runFlexibleTemplate = async (rawTemplate) => {
  const template = normalizeFlexibleTemplate(rawTemplate);
  if (!template || template.selectedTasks.length === 0) {
    message.error("自由模板不存在或没有选择任务");
    return;
  }
  if (selectedTokens.value.length === 0) {
    message.warning("请先选择要执行的账号");
    return;
  }
  const validationError = getFlexibleTemplateValidationError(template);
  if (validationError) {
    message.error(validationError);
    return;
  }
  if (isRunning.value) return;

  const batchTokenIds = [...selectedTokens.value];
  const dailyTaskIds = template.selectedTasks.filter((taskId) =>
    taskId.startsWith("daily."),
  );
  const batchTasks = template.selectedTasks
    .map(getFlexibleTask)
    .filter((task) => task?.kind === "batch")
    .filter((task) => {
      const reason = getFlexibleTaskUnavailableReason(task.value, template.settings);
      if (!reason) return true;

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `[自由模板] 跳过 ${task.label}: ${reason}`,
        type: "warning",
      });
      return false;
    });
  const failedTokenIds = new Set();
  const batchSize = Math.max(
    1,
    Math.trunc(Number(batchSettings.maxActive) || 1),
  );

  isRunning.value = true;
  shouldStop.value = false;
  // 每轮批量重新开始：不把上一轮的 IP 冷却状态带进新任务
  ipRateLimitGate.reset();
  batchResult.totalCount = batchTokenIds.length;
  batchResult.completedCount = 0;
  batchResult.failedTokenIds = [];
  batchTokenIds.forEach((tokenId) => {
    tokenStatus.value[tokenId] = "waiting";
  });
  showFlexibleTemplateManagerModal.value = false;

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 开始自由模板“${template.name}”: ${template.selectedTasks.length} 项任务，${batchTokenIds.length} 个账号 ===`,
    type: "info",
  });

  try {
    // 🔴 2026-11-08 收菜批量卡顿修复：原来按 maxActive 切固定批次 + Promise.all，
    //    一个账号撞 200350 进 限流等待，整批 9 个槽位和后面所有账号全部陪等。
    //    改成有界并发工作队列：一个账号跑完立刻关连接、释放槽位、取下一个账号；
    //    撞限流的账号只占住 1 个 worker，其余 worker 持续推进。
    const runOneToken = async (tokenId) => {
      tokenStatus.value[tokenId] = "running";

      // 每个账号独占一份 coordinator / tokenStore：cleanup 时立刻关连接 + 还槽位，
      // 不再等到「整批结束」才统一释放。
      const coordinator = createSharedConnectionCoordinator({
        acquireSlot: () => waitForConnectionSlot(),
        connect: (id) => ensureConnection(id, 2, true, true),
        close: async (id) => {
          await tokenStore.closeWebSocketConnection(id);
          const tokenName =
            tokens.value.find((token) => token.id === id)?.name || id;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `[自由模板] ${tokenName} 所有并行任务结束，连接已关闭`,
            type: "info",
          });
        },
        releaseSlot: () => releaseConnectionSlot(),
      });
      const sharedTokenStore = createFlexibleTokenStore();
      const executions = [];

      if (dailyTaskIds.length > 0) {
        executions.push(
          runFlexibleDailyTasks(
            template,
            dailyTaskIds,
            [tokenId],
            coordinator,
          ),
        );
      }

      batchTasks.forEach((task) => {
        executions.push(
          runFlexibleBatchTask(
            task,
            template,
            [tokenId],
            coordinator,
            sharedTokenStore,
          ),
        );
      });

      try {
        const results = await Promise.all(executions);
        results.forEach((taskFailedTokenIds) => {
          taskFailedTokenIds.forEach((id) => failedTokenIds.add(id));
        });
      } finally {
        await coordinator.cleanup();
      }

      tokenStatus.value[tokenId] = failedTokenIds.has(tokenId)
        ? "failed"
        : "completed";
    };

    await runWithBoundedConcurrency(batchTokenIds, batchSize, runOneToken, {
      shouldStop: () => shouldStop.value,
      beforeNext: waitForIpGate,
      onError: (tokenId, error) => {
        failedTokenIds.add(tokenId);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `[自由模板] 账号执行异常 [${tokenId}]: ${getErrorDetails(error)}`,
          type: "error",
        });
      },
    });
  } finally {
    if (shouldStop.value) {
      batchTokenIds
        .filter((tokenId) => tokenStatus.value[tokenId] !== "completed")
        .forEach((tokenId) => {
          failedTokenIds.add(tokenId);
          tokenStatus.value[tokenId] = "failed";
        });
    }

    batchResult.failedTokenIds = [...failedTokenIds];
    batchResult.completedCount =
      batchTokenIds.length - batchResult.failedTokenIds.length;
    isRunning.value = false;
    currentRunningTokenId.value = null;
    showBatchResultModal.value = true;
  }

  addLog({
    time: new Date().toLocaleTimeString(),
    message: `=== 自由模板“${template.name}”执行结束: 成功 ${batchResult.completedCount}/${batchResult.totalCount} ===`,
    type: batchResult.failedTokenIds.length > 0 ? "warning" : "success",
  });
  message.success("自由模板执行结束");
};

const executeSelectedFlexibleTemplate = () => {
  if (!selectedFlexibleTemplate.value) {
    message.warning("请选择自由模板");
    return;
  }
  return runFlexibleTemplate(selectedFlexibleTemplate.value);
};

const tasksApex = createTasksApex(createTaskDeps());
const { batchApexGuess } = tasksApex;

// 逐鹿盐山竞猜配置
const apexScheduleId = ref(46);

// 盐杯竞猜 pick 选择
const footballPick = ref(3);
const footballPickOptions = [
  { label: "主胜", value: 1 },
  { label: "平局", value: 2 },
  { label: "客胜", value: 3 },
];
const footballPickLabel = computed(() => {
  return footballPickOptions.find((o) => o.value === footballPick.value)?.label || "";
});
const onFootballPickChange = async (val) => {
  footballPick.value = val;
  await batchFootballBet(val);
};

const selectFailedBatchTokens = () => {
  const failedTokenIds = batchResult.failedTokenIds.filter((tokenId) =>
    tokens.value.some((token) => token.id === tokenId),
  );

  selectedTokens.value = [...failedTokenIds];
  showBatchResultModal.value = false;

  if (failedTokenIds.length > 0) {
    message.success(`已选中 ${failedTokenIds.length} 个错误账号`);
  }
};

const startBatch = async () => {
  if (selectedTokens.value.length === 0) return;

  const batchTokenIds = [...selectedTokens.value];
  batchResult.completedCount = 0;
  batchResult.totalCount = batchTokenIds.length;
  batchResult.failedTokenIds = [];
  isRunning.value = true;
  shouldStop.value = false;
  ipRateLimitGate.reset();
  // 不再重置logs数组，保留之前的日志
  // logs.value = [];

  // Reset status
  batchTokenIds.forEach((id) => {
    tokenStatus.value[id] = "waiting";
  });

  const runToken = async (tokenId) => {
    if (shouldStop.value) return;

    tokenStatus.value[tokenId] = "running";

    let attemptCount = 0;
    let success = false;
    let slotAcquired = false;
    const token = tokens.value.find((t) => t.id === tokenId);
    const tokenName = token?.name || tokenId;
    const templateName = getTokenTemplateName(tokenId);

    try {
      await waitForConnectionSlot();
      slotAcquired = true;

      while (!success && !shouldStop.value) {
        try {
          attemptCount++;
          if (attemptCount === 1) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== 开始执行: ${tokenName} [tokenId=${tokenId}] [模板=${templateName}] ===`,
              type: "info",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== 尝试重试: ${tokenName} [tokenId=${tokenId}] [模板=${templateName}] (第${attemptCount}次) ===`,
              type: "info",
            });
          }

          await ensureConnection(tokenId, 2, true, true);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${tokenName} [模板=${templateName}] 连接准备完成，开始执行日常任务（第${attemptCount}次）`,
            type: "info",
          });

          const runner = new DailyTaskRunner(tokenStore, {
            commandDelay: batchSettings.commandDelay,
            taskDelay: batchSettings.taskDelay,
          });

          const runResult = await runner.run(tokenId, {
            onLog: (log) => addLog(log),
            onProgress: (p) => {
              // 每个token维护自己的进度
            },
            shouldStop: () => shouldStop.value,
            maxWebSocketReconnectRetries: 2,
            onWebSocketReconnect: async ({ retryCount, maxRetries }) => {
              if (shouldStop.value) {
                throw new Error("批量任务已停止，取消WebSocket重连");
              }

              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${tokenName} 刷新WebSocket并重连（第${retryCount}/${maxRetries}次）`,
                type: "warning",
              });

              await tokenStore.closeWebSocketConnection(tokenId);
              await ensureConnection(tokenId, 2, true, true);
            },
          }, {
            ...loadSettings(tokenId),
            arenaFormation: batchSettings.arenaFormation,
            smartArenaMode: batchSettings.smartArenaMode,
          });

          if (!runResult.success) {
            tokenStatus.value[tokenId] = "failed";
            const failureDetails = runResult.error
              ? ` | ${getErrorDetails(runResult.error)}`
              : "";
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${tokenName} ${
                runResult.stopped
                  ? "已停止"
                  : `任务失败: ${runResult.failedTask || "未知任务"}`
              }${failureDetails}`,
              type: "error",
            });
            break;
          }

          success = true;
          tokenStatus.value[tokenId] = "completed";
          batchResult.completedCount++;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${tokenName} 执行完成 ===`,
            type: "success",
          });
        } catch (error) {
          const errorDetails = getErrorDetails(error);
          if (shouldStop.value) {
            tokenStatus.value[tokenId] = "failed";
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${tokenName} 执行失败: ${errorDetails}`,
              type: "error",
            });
            break;
          }

          // 400340 已由 tokenStore 统一处理（弹窗 + 按可调间隔重试，成功自关）；
          // 这里只在其它限流码上兜底重试。
          if (isRateLimitError(error)) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${tokenName} 触发服务器限流或屏蔽: ${errorDetails}，${
                Math.round(getRateLimitRetryMs() / 1000)
              }秒后重试当前账号...`,
              type: "warning",
            });
            await new Promise((r) => setTimeout(r, getRateLimitRetryMs()));
          } else {
            tokenStatus.value[tokenId] = "failed";
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${tokenName} 遇到非限流错误，停止该账号任务: ${errorDetails}`,
              type: "error",
            });
            break;
          }
        } finally {
          tokenStore.closeWebSocketConnection(tokenId);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${tokenName} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
            type: "info",
          });
        }
      }

      if (!success && tokenStatus.value[tokenId] === "running") {
        tokenStatus.value[tokenId] = "failed";
      }
    } finally {
      if (slotAcquired) {
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${tokenName} 任务槽位已释放 (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    }
  };

  const batchSize = Math.max(
    1,
    Math.trunc(Number(batchSettings.maxActive) || 1),
  );

  // 🔴 2026-11-08：有界并发工作队列替代「固定批次 + Promise.all」。
  // 一个账号卡在 限流等待时，其余 worker 继续推进后续账号，不再等整批结束。
  // runToken 自己负责 acquire / 在 finally 里 release，跑完一个立刻让出槽位。
  await runWithBoundedConcurrency(batchTokenIds, batchSize, runToken, {
    shouldStop: () => shouldStop.value,
    beforeNext: waitForIpGate,
    onError: (tokenId, error) => {
      tokenStatus.value[tokenId] = "failed";
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 账号执行异常 [${tokenId}]: ${getErrorDetails(error)} ===`,
        type: "error",
      });
    },
  });

  // 所有批次完成后再展示结果
  await new Promise((r) => setTimeout(r, 1000));

  isRunning.value = false;
  currentRunningTokenId.value = null;
  batchResult.failedTokenIds = batchTokenIds.filter(
    (tokenId) => tokenStatus.value[tokenId] === "failed",
  );
  showBatchResultModal.value = true;
  message.success("批量任务执行结束");
};

const stopBatch = () => {
  shouldStop.value = true;
  // 终止所有正在等待的限流重试，否则 400340 的 5 秒重试循环会一直挂着
  tokenStore.abortRateLimitRetry?.();
  addLog({
    time: new Date().toLocaleTimeString(),
    message: "正在停止...",
    type: "warning",
  });
};
</script>

<style scoped>
.batch-daily-tasks {
  padding: 20px;
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
}

.main-layout {
  display: flex;
  gap: 20px;
  height: 100%;
  overflow: hidden;
}

.left-column {
  flex: 1;
  overflow-y: auto;
  min-width: 0;
  padding-right: 8px;
}

.right-column {
  width: 400px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  height: 700px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.token-item {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1.85fr);
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.token-name {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary, #333);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.token-meta {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  overflow: hidden;
}

.token-meta :deep(.n-tag) {
  flex-shrink: 0;
  margin-left: 0 !important;
}

.token-groups {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 4px;
  overflow: hidden;
  flex-wrap: nowrap;
}

.flexible-template-runner {
  margin-top: 16px;
  border-top: 3px solid #0b7285;
}

.flexible-template-runner__content {
  display: flex;
  align-items: center;
  gap: 10px;
}

.flexible-template-select {
  width: min(420px, 100%);
}

.flexible-template-runner__meta {
  margin-top: 10px;
  color: #6b7280;
  font-size: 12px;
}

.flexible-manager-toolbar,
.flexible-editor-heading,
.flexible-template-row,
.flexible-manager-footer,
.flexible-editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.flexible-manager-toolbar {
  padding-bottom: 14px;
  border-bottom: 1px solid #e5e7eb;
}

.flexible-manager-title,
.flexible-editor-heading__title,
.flexible-conditional-settings__title {
  color: var(--text-primary, #1f2937);
  font-size: 15px;
  font-weight: 600;
}

.flexible-manager-subtitle,
.flexible-editor-heading__meta,
.flexible-template-row__meta {
  color: #6b7280;
  font-size: 12px;
}

.flexible-template-list {
  max-height: 480px;
  overflow-y: auto;
}

.flexible-template-row {
  min-height: 68px;
  padding: 12px 4px;
  border-bottom: 1px solid #e5e7eb;
}

.flexible-template-row__main {
  min-width: 0;
}

.flexible-template-row__name {
  overflow: hidden;
  color: var(--text-primary, #1f2937);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.flexible-template-row__actions {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
}

.flexible-template-empty {
  padding: 42px 0;
}

.flexible-manager-footer,
.flexible-editor-footer {
  justify-content: flex-end;
  margin-top: 16px;
}

.flexible-template-editor {
  max-height: min(72vh, 760px);
  padding-right: 6px;
  overflow-y: auto;
}

.flexible-editor-name {
  max-width: 520px;
}

.flexible-editor-heading {
  margin: 20px 0 8px;
}

.flexible-task-group {
  padding: 14px 0;
  border-top: 1px solid #e5e7eb;
}

.flexible-task-group__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  color: var(--text-primary, #1f2937);
  font-size: 14px;
  font-weight: 600;
}

.flexible-task-grid,
.flexible-settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px 18px;
}

.flexible-task-option {
  min-width: 0;
}

.flexible-task-option :deep(.n-checkbox__label) {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  white-space: normal;
}

.flexible-conditional-settings {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid #e5e7eb;
}

.flexible-conditional-settings__title {
  margin-bottom: 10px;
}


.group-tag {
  max-width: 96px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
}

.log-card {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.custom-card-header {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.log-card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.card-title {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.log-count {
  margin-left: 12px;
  font-size: 12px;
  font-weight: 400;
  color: #86909c;
}

.log-error-tag {
  flex-shrink: 0;
}

.log-header-controls {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  justify-content: space-between;
  flex-wrap: wrap;
  min-width: 0;
}

.log-control-group {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  min-width: 0;
}

.log-control-group--actions {
  justify-content: flex-end;
  margin-left: auto;
}

/* Cron Parser Styles */
.cron-parser {
  margin-top: 12px;
  padding: 12px;
  background-color: var(--bg-tertiary);
  border-radius: 8px;
}

.cron-validation {
  margin-bottom: 12px;
  padding: 8px;
  border-radius: 4px;
}

.cron-validation.success {
  background-color: rgba(24, 160, 88, 0.12);
}

.cron-validation.error {
  background-color: rgba(235, 87, 87, 0.12);
}

.cron-next-runs h4 {
  margin: 0 0 8px 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.cron-next-runs ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.cron-next-runs li {
  padding: 6px 0;
  font-size: 13px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-color);
}

.cron-next-runs li:last-child {
  border-bottom: none;
}

.log-card :deep(.n-card__content) {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.log-container {
  flex: 1;
  overflow-y: auto;
  background: #f5f5f5;
  padding: 10px;
  border-radius: 4px;
  margin-top: 10px;
  font-family: monospace;
  min-height: 200px;
}

.log-item {
  margin-bottom: 4px;
  font-size: 12px;
  /* 视口外的行直接跳过排版/绘制（日志常驻几千行时的关键优化）；
     不支持的浏览器（老 Safari）自动降级为普通元素，无副作用 */
  content-visibility: auto;
  contain-intrinsic-size: auto 18px;
}

.log-item.error {
  color: #d03050;
}

.log-item.success {
  color: #18a058;
}

.log-item.warning {
  color: #f0a020;
}

.log-item.info {
  color: #333;
}

.time {
  color: #999;
  margin-right: 8px;
}

.token-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 42px;
  padding: 6px 8px;
  box-sizing: border-box;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 6px;
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease;
}

.token-row:hover {
  background-color: rgba(24, 160, 88, 0.04);
  border-color: rgba(24, 160, 88, 0.35);
}

.token-checkbox {
  flex: 1 1 auto;
  min-width: 0;
}

.token-row :deep(.n-checkbox__label) {
  flex: 1;
  min-width: 0;
}

.token-settings-button {
  flex-shrink: 0;
}

.batch-result-content {
  text-align: center;
  padding: 12px 0 4px;
}

.batch-result-count {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 12px;
  color: var(--text-primary);
  font-size: 36px;
  line-height: 1;
}

.batch-result-count span {
  color: var(--text-secondary);
  font-size: 24px;
}

.batch-result-label {
  margin-top: 12px;
  color: var(--text-secondary);
  font-size: 14px;
}

.batch-failed-tokens {
  margin-top: 18px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
  text-align: left;
}

.batch-failed-title {
  margin-bottom: 8px;
  color: #d03050;
  font-size: 14px;
  font-weight: 600;
}

.batch-failed-token {
  padding: 3px 0;
  color: var(--text-primary);
  font-size: 13px;
}

.batch-no-failures {
  margin-top: 18px;
  color: #18a058;
  font-size: 14px;
}

.xian-master-result-content {
  max-height: 60vh;
  overflow-y: auto;
}

.xian-master-result-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 10px 12px;
  color: var(--text-secondary);
  font-size: 13px;
  background: var(--action-color-hover, #f5f5f5);
  border-radius: 6px;
}

.xian-master-result-list {
  margin-top: 16px;
}

.xian-master-result-title {
  margin-bottom: 8px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.xian-master-result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border-color);
}

.xian-master-result-role {
  min-width: 0;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.xian-master-result-role span {
  display: block;
  margin-top: 3px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 400;
}

.xian-master-result-boss {
  flex-shrink: 0;
  color: #d03050;
  font-size: 13px;
}

/* Settings Modal Styles */
.settings-grid {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.setting-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.setting-label {
  font-size: 14px;
  color: #666;
}

.setting-switches {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid #eee;
}

.switch-row:last-child {
  border-bottom: none;
}

.switch-label {
  font-size: 14px;
  color: #666;
}

.weird-tower-count-input {
  width: 86px;
  flex-shrink: 0;
}

.weird-tower-count-unit {
  display: inline-flex;
  align-items: center;
  height: 28px;
  color: #666;
  font-size: 14px;
}

/* 「临时活动」系列标签页共用的小输入框 / 提示文字样式
   （类名沿用 xiaoyaojin-*：现在由金鱼标签页与金鱼商店区块共用；改名会牵动多处，故保留） */
.xiaoyaojin-draws-input {
  width: 96px;
  flex-shrink: 0;
}

.xiaoyaojin-hint {
  color: #86909c;
  font-size: 12px;
  line-height: 1.6;
}

/* 「临时活动」标签页无活动时的占位样式（当前有盐场淘汰赛助威，保留备用） */
.temporary-activity-empty {
  padding: 24px 0;
}

/* 金鱼商店购物列表行：勾选 + 折扣输入横排 */
.goldenfish-shop-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 检测金鱼号：例外 server id 输入框 + 结果摘要 */
.goldenfish-exclude-input {
  width: 240px;
}

.goldenfish-detect-summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid #eee;
  border-radius: 6px;
  background: #fafafa;
  font-size: 12px;
  color: #4e5969;
}

.goldenfish-detect-names {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

/* Responsive Design */
@media (max-width: 1200px) {
  .right-column {
    width: 380px;
  }
}

@media (max-width: 992px) {
  .batch-daily-tasks {
    height: auto;
    overflow: visible;
  }

  .main-layout {
    flex-direction: column;
    height: auto;
    overflow: visible;
  }

  .left-column {
    overflow-y: visible;
    padding-right: 0;
  }

  .right-column {
    width: 100%;
    height: auto;
    flex-shrink: 0;
  }

  .log-container {
    height: 300px;
    min-height: 300px;
  }
}

@media (max-width: 768px) {
  .batch-daily-tasks {
    padding: 12px;
    height: 100vh;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .main-layout {
    height: auto;
    overflow: visible;
    flex-direction: column;
  }

  .left-column {
    overflow: visible;
    padding-right: 0;
    flex: none;
    height: auto;
  }

  .right-column {
    height: auto;
    width: 100%;
    flex: none;
  }

  .page-header {
    flex-direction: column;
    gap: 12px;
    align-items: stretch;
  }

  .page-header .actions {
    display: flex;
    gap: 8px;
  }

  .flexible-template-runner__content,
  .flexible-manager-toolbar,
  .flexible-template-row {
    align-items: stretch;
    flex-direction: column;
  }

  .flexible-template-select {
    width: 100%;
  }

  .flexible-template-row__actions {
    flex-wrap: wrap;
  }

  .flexible-task-grid,
  .flexible-settings-grid {
    grid-template-columns: 1fr;
  }

  .log-card {
    height: auto !important;
  }

  .log-card :deep(.n-card__content) {
    flex: none !important;
    overflow: visible !important;
    display: block !important;
  }

  .log-container {
    height: 300px;
    min-height: 300px;
    flex: none !important;
  }

  .log-header-controls {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }

  .log-control-group {
    gap: 4px 8px;
  }

  .log-control-group--actions {
    justify-content: flex-start;
    margin-left: 0;
  }

  .log-card-title-row {
    align-items: flex-start;
  }

  /* 批量功法残卷赠送样式 */
  .recipient-info:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);
  }

  /* 头像悬停效果 */
  .avatar-container:hover {
    transform: scale(1.05);
    box-shadow: 0 6px 16px rgba(102, 126, 234, 0.3);
  }

  /* 加载动画 */
  @keyframes spin {
    0% {
      transform: rotate(0deg);
    }

    100% {
      transform: rotate(360deg);
    }
  }

  /* Token分组管理样式 */
  .group-selection-section {
    padding: 12px;
    background-color: #f5f7fa;
    border-radius: 8px;
    border: 1px solid #e5e7eb;
  }

  .group-tag {
    padding: 8px 12px;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.3s ease;
    user-select: none;
    text-align: center;
    font-weight: 500;
  }

  .group-tag:hover {
    transform: translateY(-2px);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  .group-tag-selected {
    color: white;
    font-weight: 600;
  }

  /* 响应式设计 */
  @media (max-width: 600px) {
    .recipient-info {
      flex-direction: column;
      align-items: center;
      text-align: center;
    }

    .avatar-container {
      margin-bottom: 12px;
    }
  }
}
</style>

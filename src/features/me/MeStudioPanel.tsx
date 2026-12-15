import { useState, useSyncExternalStore } from 'react';
import { Platform, Share, TextInput, useWindowDimensions, View } from 'react-native';

import {
  buildCharioteerPluginManifest,
  CHARIOTEER_PLUGIN_PROTOCOL_VERSION,
  detectRuntimeHostMode,
} from '@/core/charioteer-plugin';
import {
  backupFilename,
  buildPersonalDataBackup,
  parsePersonalDataBackup,
} from '@/core/data-export';
import { computeLocalDay } from '@/core/local-day';
import type { StudyRecord } from '@/core/study';
import type { TrainingSet } from '@/core/training';
import type { WeightRecord } from '@/core/weight-stats';
import { readBookkeepingState, writeBookkeepingState } from '@/data/bookkeeping';
import {
  readPledgeVault,
  readSanctuaryStageState,
  readTimeCapsules,
  writePledgeVault,
  writeSanctuaryStageState,
  writeTimeCapsules,
} from '@/data/life-gamification';
import {
  readDailyHabits,
  readLifeMilestones,
  readOkrObjectives,
  writeDailyHabits,
  writeLifeMilestones,
  writeOkrObjectives,
} from '@/data/life-milestones-okr';
import {
  getStudioSyncStatus,
  subscribeStudioSyncStatus,
  syncStudioWithCloud,
} from '@/data/studio-sync';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import {
  readMasteryGoals,
  readTimeBlocks,
  writeMasteryGoals,
  writeTimeBlocks,
} from '@/data/time-block-tracker';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { layoutClassForWidth } from '@/ui/layout-class';
import { Field, Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { showToast } from '@/ui/toast';
import { useI18n } from '@/ui/use-i18n';
import { WearableSyncHub } from '@/ui/WearableSyncHub';

ensureStudioSyncRegistered();

export function exportPersonalBackupPayload({
  timeZone,
  daySwitch,
  weights,
  trainingSets,
  studyRecords,
}: {
  timeZone: string;
  daySwitch: string;
  weights: readonly WeightRecord[];
  trainingSets: readonly TrainingSet[];
  studyRecords: readonly StudyRecord[];
}) {
  const now = new Date();
  const localDay = computeLocalDay(now, timeZone, daySwitch);
  const payload = buildPersonalDataBackup({
    exportedAt: now,
    timeZone,
    daySwitch,
    weights,
    trainingSets,
    studyRecords,
    sanctuary: {
      timeBlocks: readTimeBlocks(),
      masteryGoals: readMasteryGoals(),
      objectives: readOkrObjectives(),
      habits: readDailyHabits(),
      milestones: readLifeMilestones(),
      pledgeVault: readPledgeVault(),
      stageState: readSanctuaryStageState(),
      timeCapsules: readTimeCapsules(),
      bookkeeping: readBookkeepingState(),
    },
  });
  return { localDay, payload, json: JSON.stringify(payload, null, 2) };
}

export default function MeStudioPanel({
  timeZone,
  daySwitch,
  liveWeights,
  liveTrainingSets,
  liveStudyRecords,
  onSaveWeight,
}: {
  timeZone: string;
  daySwitch: string;
  liveWeights: readonly WeightRecord[];
  liveTrainingSets: readonly TrainingSet[];
  liveStudyRecords: readonly StudyRecord[];
  onSaveWeight: (kg: number) => Promise<unknown>;
}) {
  const { width } = useWindowDimensions();
  const layout = layoutClassForWidth(width);
  const { color } = useTheme();
  const { t } = useI18n();
  const [showRestoreBox, setShowRestoreBox] = useState(false);
  const [restoreJsonText, setRestoreJsonText] = useState('');
  const syncStatus = useSyncExternalStore(
    subscribeStudioSyncStatus,
    getStudioSyncStatus,
    getStudioSyncStatus,
  );

  const syncStatusText =
    syncStatus.mode === 'syncing'
      ? t(
          `正在云端同步（待传 ${syncStatus.pendingCount} 条）`,
          `Syncing (${syncStatus.pendingCount} pending)`,
        )
      : syncStatus.mode === 'offline-queued'
        ? t(
            `离线队列缓存中（待补传 ${syncStatus.pendingCount} 条，联网自动补传）`,
            `Offline Outbox (${syncStatus.pendingCount} queued)`,
          )
        : syncStatus.mode === 'synced'
          ? t('云端实时同步已就绪（记账 · 时间块 · 心愿 · OKR）', 'Cloud Sync Active (Ledger · Blocks · Wishes · OKRs)')
          : t('本机离线模式（登录后自动开启多端云同步）', 'Local-Only Mode (Sign in to enable Cloud Sync)');

  const pluginManifest = buildCharioteerPluginManifest();
  const hostMode =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? detectRuntimeHostMode({
          hasHostGlobal: Boolean(
            (window as unknown as { __charioteerHost?: unknown }).__charioteerHost,
          ),
          search: window.location?.search ?? '',
        })
      : 'standalone';

  async function onExportBackup() {
    const { localDay, json } = exportPersonalBackupPayload({
      timeZone,
      daySwitch,
      weights: liveWeights,
      trainingSets: liveTrainingSets,
      studyRecords: liveStudyRecords,
    });
    const filename = backupFilename(localDay);

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
        showToast({ text: t(`✓ 已导出全量备份 ${filename}`, `✓ Exported full backup ${filename}`) });
        return;
      } catch {
        // Fall through to clipboard or Share API
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(json);
        showToast({ text: t('✓ 已复制全量 JSON 备份到剪贴板', '✓ Copied full JSON backup to clipboard') });
        return;
      }
    }

    try {
      await Share.share({ title: filename, message: json });
    } catch {
      showToast({ text: t('导出未完成，请重试', 'Export failed, please retry'), tone: 'error' });
    }
  }

  async function onCopySyncSnapshot() {
    const { json } = exportPersonalBackupPayload({
      timeZone,
      daySwitch,
      weights: liveWeights,
      trainingSets: liveTrainingSets,
      studyRecords: liveStudyRecords,
    });
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(json);
      showToast({
        text: t(
          '✓ 已复制跨端同步 JSON 到剪贴板（可在手机/电脑端粘贴恢复）',
          '✓ Copied cross-device JSON snapshot to clipboard',
        ),
      });
      return;
    }
    try {
      await Share.share({ title: 'viastela-sync.json', message: json });
    } catch {
      showToast({ text: t('复制失败，请重试', 'Copy failed'), tone: 'error' });
    }
  }

  function applyParsedBackup(rawText: string) {
    try {
      const parsed = parsePersonalDataBackup(rawText);
      if (parsed.sanctuary) {
        if (parsed.sanctuary.timeBlocks) writeTimeBlocks(parsed.sanctuary.timeBlocks);
        if (parsed.sanctuary.masteryGoals) writeMasteryGoals(parsed.sanctuary.masteryGoals);
        if (parsed.sanctuary.objectives) writeOkrObjectives(parsed.sanctuary.objectives);
        if (parsed.sanctuary.habits) writeDailyHabits(parsed.sanctuary.habits);
        if (parsed.sanctuary.milestones) writeLifeMilestones(parsed.sanctuary.milestones);
        if (parsed.sanctuary.pledgeVault) writePledgeVault(parsed.sanctuary.pledgeVault);
        if (parsed.sanctuary.stageState) writeSanctuaryStageState(parsed.sanctuary.stageState);
        if (parsed.sanctuary.timeCapsules) writeTimeCapsules(parsed.sanctuary.timeCapsules);
        if (parsed.sanctuary.bookkeeping) writeBookkeepingState(parsed.sanctuary.bookkeeping);
      }
      for (const w of parsed.weights.slice(-10)) {
        void onSaveWeight(w.weightKg);
      }
      setShowRestoreBox(false);
      setRestoreJsonText('');
      showToast({
        text: t(
          `✓ 已成功恢复备份（含微缩书房、时间块、OKR 与 ${parsed.counts.weights} 条体重）`,
          `✓ Restored backup (${parsed.counts.weights} weights + Sanctuary state)`,
        ),
      });
    } catch (err) {
      showToast({
        text:
          err instanceof Error
            ? err.message
            : t('备份 JSON 格式有误，请检查后重试', 'Invalid backup JSON format'),
        tone: 'error',
      });
    }
  }

  async function onPasteAndRestoreClipboard() {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim().startsWith('{')) {
          applyParsedBackup(clip.trim());
          return;
        }
      } catch {
        // Fall back to manual paste box
      }
    }
    setShowRestoreBox(true);
  }

  async function onCopyPluginManifest() {
    const json = JSON.stringify(pluginManifest, null, 2);
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(json);
      showToast({
        text: t('已复制星途工作台配置清单', 'Copied workbench manifest'),
      });
      return;
    }
    try {
      await Share.share({ title: 'viastela-workbench.json', message: json });
    } catch {
      showToast({ text: t('复制未完成，请重试', 'Copy failed, please retry'), tone: 'error' });
    }
  }

  return (
    <Stack gap="md">
      <Card>
        <Stack gap="md">
          <Text variant="heading">
            {t('全量数据备份与跨端同步（Mac ⇄ 手机）', 'Full Backup & Cross-Device Sync (Mac ⇄ Mobile)')}
          </Text>
          <Field
            label={t('多端云同步状态', 'Cloud Sync Status')}
            value={syncStatusText}
          />
          <Field
            label={t('全量数据概览', 'Full Data Summary')}
            value={t(
              `体重 ${liveWeights.length} · 训练 ${liveTrainingSets.length} · 学习 ${liveStudyRecords.length}`,
              `Weights ${liveWeights.length} · Workouts ${liveTrainingSets.length} · Study ${liveStudyRecords.length}`,
            )}
          />
          <Text variant="muted">
            {t(
              '登录账号后，记账、心愿金、时间块与 OKR 会自动跨手机与电脑双向云同步（离线修改自动进队列）；同时仍可导出全量 JSON 备份。',
              'When signed in, bookkeeping, wish vault, time blocks, and OKRs sync automatically across devices with offline outbox queuing; JSON backup stays available.',
            )}
          </Text>
          <Stack gap="sm">
            {syncStatus.mode !== 'local' ? (
              <Button
                label={t('立即刷新云端同步', 'Sync Cloud Now')}
                variant="secondary"
                loading={syncStatus.mode === 'syncing'}
                onPress={() =>
                  void syncStudioWithCloud().then(() =>
                    showToast({ text: t('✓ 已刷新多端云端同步', '✓ Cloud sync refreshed') }),
                  )
                }
              />
            ) : null}
            <Button
              label={t('导出 JSON 备份', 'Export JSON Backup')}
              variant="secondary"
              onPress={() => void onExportBackup()}
            />
            <Button
              label={t('复制跨端同步码 (JSON)', 'Copy Sync JSON')}
              variant="secondary"
              onPress={() => void onCopySyncSnapshot()}
            />
            <Button
              label={t('粘贴 / 导入恢复备份', 'Paste / Restore JSON Backup')}
              variant="ghost"
              onPress={() => void onPasteAndRestoreClipboard()}
            />
          </Stack>
          {showRestoreBox ? (
            <View
              style={{
                padding: theme.space.sm,
                borderRadius: theme.radius.sm,
                borderWidth: theme.border.width,
                borderColor: color.line,
                backgroundColor: color.surface,
                gap: theme.space.xs,
              }}
            >
              <Text variant="caption">
                {t(
                  '将导出的 JSON 备份内容粘贴在下方，点击「立即恢复」即可同步全部数据：',
                  'Paste your exported JSON backup below and tap Restore Now:',
                )}
              </Text>
              <TextInput
                value={restoreJsonText}
                onChangeText={setRestoreJsonText}
                placeholder='{"version": 1, "weights": [...], "sanctuary": {...}}'
                placeholderTextColor={color.muted}
                multiline
                style={{
                  minHeight: theme.layout.row,
                  padding: theme.space.xs,
                  borderRadius: theme.radius.sm,
                  borderWidth: theme.border.width,
                  borderColor: color.line,
                  color: color.ink,
                  fontFamily: theme.fontFamily.mono,
                  fontSize: theme.font.caption,
                }}
              />
              <Stack gap="xs">
                <Button
                  label={t('✓ 立即恢复数据', '✓ Restore Now')}
                  onPress={() => applyParsedBackup(restoreJsonText)}
                />
                <Button
                  label={t('取消', 'Cancel')}
                  variant="ghost"
                  onPress={() => {
                    setShowRestoreBox(false);
                    setRestoreJsonText('');
                  }}
                />
              </Stack>
            </View>
          ) : null}
        </Stack>
      </Card>

      <Card>
        <Stack gap="md">
          <Text variant="heading">
            {t('星途跨端工作台与快捷键协议', 'Cross-Device Workbench & Shortcuts')}
          </Text>
          <Field
            label={t('当前运行形态', 'Runtime Mode')}
            value={
              hostMode === 'charioteer-host'
                ? t('桌面扩展宿主模式 (Desktop Host)', 'Desktop Host Mode')
                : t('独立应用运行 (Local-First 跨端工作台)', 'Standalone App (Local-First Workbench)')
            }
          />
          <Field
            label={t('工作台模块标识', 'Workbench Identifier')}
            value={`${pluginManifest.id} · Protocol v${CHARIOTEER_PLUGIN_PROTOCOL_VERSION}`}
            hint={t(
              '支持 macOS / iOS / Android / Web 全平台离线优先运行与全局 4D 自然语言指令调起。',
              'Runs offline-first across macOS/iOS/Android/Web with global 4D Omnibar commands.',
            )}
          />
          {Platform.OS === 'web' && layout !== 'compact' ? (
            <Field
              label={t('工作台全局快捷键', 'Global Shortcuts')}
              value={t(
                '⌘K 快记面板 · ⌘P 指令面板 · ⌘T 切换暖纸/暗金 · ⌥L 切换中/英 · ⌘1–⌘9 切换栏目',
                '⌘K Quick Log · ⌘P Command Palette · ⌘T Theme (Warm/Gold) · ⌥L Language · ⌘1–⌘9 Tabs',
              )}
            />
          ) : null}
          <Button
            label={t('复制星途工作台配置清单', 'Copy Workbench Manifest')}
            variant="secondary"
            onPress={() => void onCopyPluginManifest()}
          />
        </Stack>
      </Card>

      {Platform.OS === 'web' ? (
        <WearableSyncHub
          latestWeightKg={liveWeights[0]?.weightKg}
          onSyncWeightKg={onSaveWeight}
        />
      ) : null}
    </Stack>
  );
}

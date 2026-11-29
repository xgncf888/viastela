import { useCallback, useMemo } from 'react';
import { Modal, Platform, Pressable, View } from 'react-native';

import {
  buildCharioteerPluginManifest,
  type CharioteerCommandContribution,
  type RuntimeHostMode,
} from '@/core/charioteer-plugin';
import { computeLocalDay, formatMonthDay } from '@/core/local-day';
import type { OmnibarIntent } from '@/core/omnibar';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { useStudy } from '@/features/study/StudyProvider';
import { useTraining } from '@/features/training/TrainingProvider';
import { useWeight } from '@/features/weight/WeightProvider';
import { executeParsedOmnibarIntent, StudioMatrixBentoCard } from '@/ui/CharioteerMobileCockpit';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { showToast } from '@/ui/toast';
import { useI18n } from '@/ui/use-i18n';
import { WorkbenchCommandPalette, WorkbenchScopeModal } from '@/ui/WorkbenchConsole';

export default function StudioShellOverlays({
  studioDrawerOpen,
  paletteOpen,
  scopeOpen,
  runtimeMode,
  onCloseStudioDrawer,
  onOpenPalette,
  onClosePalette,
  onCloseScope,
  onNavigateHref,
  onExecuteCommandId,
}: {
  studioDrawerOpen: boolean;
  paletteOpen: boolean;
  scopeOpen: boolean;
  runtimeMode: RuntimeHostMode;
  onCloseStudioDrawer: () => void;
  onOpenPalette: () => void;
  onClosePalette: () => void;
  onCloseScope: () => void;
  onNavigateHref: (href: string) => void;
  onExecuteCommandId: (commandId: string) => void;
}) {
  const { color, scheme, toggleTheme } = useTheme();
  const { locale, t } = useI18n();
  const weight = useWeight();
  const training = useTraining();
  const study = useStudy();

  const manifest = useMemo(
    () =>
      buildCharioteerPluginManifest({
        today: formatMonthDay(computeLocalDay(new Date(), weight.timeZone, weight.daySwitch)),
        assets: '¥ 资产',
        trend: '⌘3',
        timeline: locale === 'en' ? 'Log' : '台账',
      }),
    [locale, weight.daySwitch, weight.timeZone],
  );

  const handleExecuteOmnibar = useCallback(
    (intent: OmnibarIntent) => {
      onClosePalette();
      const accountingDay = computeLocalDay(new Date(), weight.timeZone, weight.daySwitch);
      executeParsedOmnibarIntent(
        intent,
        accountingDay,
        {
          onSaveWeight: (kg) => void weight.saveWeight(kg),
          onSaveWorkout: (input) => {
            for (let i = 0; i < input.setsCount; i += 1) {
              void training.saveSet({
                exercise: input.exercise,
                reps: input.reps,
                weightKg: input.weightKg,
                bandLevel: null,
              });
            }
          },
          onSaveStudy: (input) => void study.saveRecord(input),
        },
        t,
      );
    },
    [onClosePalette, study, t, training, weight],
  );

  async function copyPluginManifest() {
    const json = JSON.stringify(manifest, null, 2);
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(json);
      showToast({
        text: t('已复制星途工作台配置清单', 'Copied workbench manifest'),
      });
      onClosePalette();
      onCloseScope();
    }
  }

  return (
    <>
      {studioDrawerOpen ? (
        <Modal
          visible={studioDrawerOpen}
          transparent
          animationType="fade"
          onRequestClose={onCloseStudioDrawer}
        >
          <View style={{ flex: 1, justifyContent: 'flex-end' }}>
            <Pressable
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: color.overlay,
              }}
              onPress={onCloseStudioDrawer}
            />
            <View
              style={{
                position: 'relative',
                zIndex: 1,
                backgroundColor: color.card,
                borderTopLeftRadius: theme.radius.sheet,
                borderTopRightRadius: theme.radius.sheet,
                borderTopWidth: theme.border.width,
                borderColor: color.line,
                padding: theme.space.md,
                paddingBottom: theme.space.xl,
                gap: theme.space.sm,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="label" style={{ fontWeight: theme.fontWeight.semibold }}>
                  {t('✦ 星途专业工作室矩阵 · Studio', '✦ Studio Workbench')}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xs }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('切换主题', 'Toggle theme')}
                    onPress={toggleTheme}
                    style={{ paddingHorizontal: theme.space.sm, paddingVertical: theme.space.xs }}
                  >
                    <Text variant="caption" tone="muted">
                      {scheme === 'dark' ? t('☀ 暖纸色', '☀ Warm') : t('✦ 暗金色', '✦ Gold')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('收起工作室抽屉', 'Close studio drawer')}
                    onPress={onCloseStudioDrawer}
                    style={{ paddingHorizontal: theme.space.sm, paddingVertical: theme.space.xs }}
                  >
                    <Text variant="caption" tone="muted">
                      {t('收起 ✕', 'Close ✕')}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <StudioMatrixBentoCard
                onSelectHref={(href) => {
                  onCloseStudioDrawer();
                  onNavigateHref(href);
                }}
              />
              <View style={{ flexDirection: 'row', gap: theme.space.sm }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('快速记录面板', 'Quick Log')}
                  onPress={() => {
                    onCloseStudioDrawer();
                    openRecordSheet();
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: theme.space.sm,
                    borderRadius: theme.radius.pill,
                    borderWidth: theme.border.width,
                    borderColor: color.accent,
                    backgroundColor: color.accentSoft,
                    alignItems: 'center',
                  }}
                >
                  <Text variant="caption" style={{ color: color.accent, fontWeight: theme.fontWeight.semibold }}>
                    {t('＋ 快速记录面板 (⌘K)', '＋ Quick Log (⌘K)')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('打开 4D 自然语言指令台', 'Open 4D Omnibar Palette')}
                  onPress={() => {
                    onCloseStudioDrawer();
                    onOpenPalette();
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: theme.space.sm,
                    borderRadius: theme.radius.pill,
                    borderWidth: theme.border.width,
                    borderColor: color.line,
                    backgroundColor: color.surface,
                    alignItems: 'center',
                  }}
                >
                  <Text variant="caption" style={{ fontWeight: theme.fontWeight.semibold }}>
                    {t('⌘P 4D 自然语言指令台', '⌘P 4D Omnibar Palette')}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      <WorkbenchCommandPalette
        visible={paletteOpen}
        mode={runtimeMode}
        manifest={manifest}
        onClose={onClosePalette}
        onExecuteCommand={(cmd: CharioteerCommandContribution) => {
          onClosePalette();
          onExecuteCommandId(cmd.id);
        }}
        onExecuteOmnibar={handleExecuteOmnibar}
        onCopyManifest={() => void copyPluginManifest()}
      />

      <WorkbenchScopeModal
        visible={scopeOpen}
        mode={runtimeMode}
        manifest={manifest}
        onClose={onCloseScope}
        onCopyManifest={() => void copyPluginManifest()}
      />
    </>
  );
}

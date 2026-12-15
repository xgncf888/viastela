import { Suspense, useState } from 'react';
import { Platform, Share } from 'react-native';
import { router } from 'expo-router';

import { brand } from '@/config/brand';
import { clearLocalModeData, isLocalOnlySession, leaveLocalMode } from '@/data/auth';
import { useAuth } from '@/features/auth/AuthProvider';
import { AvatarPicker } from '@/features/me/AvatarPicker';
import { homeScreenInstallHint } from '@/features/me/home-screen-hint';
import { RemindersCard } from '@/features/me/RemindersCard';
import { SettingsCard } from '@/features/me/SettingsCard';
import { StudioEntry } from '@/features/me/StudioEntry';
import { SIGN_OUT_FAILED_EN, SIGN_OUT_FAILED_ZH, SIGN_OUT_LEAVING_EN, SIGN_OUT_LEAVING_ZH, SignOutFailedNotice } from '@/features/auth/SignOutFailed';
import { unsyncedSignOutCopy, useGuardedSignOut } from '@/features/me/use-guarded-sign-out';
import { useShellInset } from '@/ui/chrome';
import { useOptionalStudy } from '@/features/study/StudyProvider';
import { useOptionalTraining } from '@/features/training/TrainingProvider';
import { excludePending } from '@/features/weight/weight-copy';
import { useWeight } from '@/features/weight/WeightProvider';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Content } from '@/ui/Content';
import { Dialog } from '@/ui/Dialog';
import { Field, ScreenHeader, Stack } from '@/ui/layout';
import { Screen } from '@/ui/Screen';
import { Text } from '@/ui/Text';
import { TextField } from '@/ui/TextField';
import { showToast } from '@/ui/toast';
import { InteractionLockProvider } from '@/ui/interaction-lock';
import { useI18n } from '@/ui/use-i18n';
import { StudioLoadingFallback, StudioSectionToggle } from '@/ui/WorkbenchPills';
import { lazyStudio } from '@/features/shell/lazy-studio';

const LazyMeStudioPanel = lazyStudio((mod) => mod.MeStudioPanel, { silent: true, holdPlace: true });

function installHint(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return homeScreenInstallHint({
    web: true,
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    standalone: window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true,
  });
}

export function MeScreen() {
  const { session } = useAuth();
  const weight = useWeight();
  const training = useOptionalTraining();
  const study = useOptionalStudy();
  const { daySwitch, timeZone, saveDaySwitch } = weight;
  const inset = useShellInset();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [confirmLeaveLocal, setConfirmLeaveLocal] = useState(false);
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [studioExpanded, setStudioExpanded] = useState(false);
  const guardedSignOut = useGuardedSignOut();
  const unsynced = unsyncedSignOutCopy(guardedSignOut.pending);
  const value = draft ?? daySwitch;
  const localAccount = isLocalOnlySession(session);
  const hint = installHint();
  const { t } = useI18n();
  const leaveFailed = guardedSignOut.phase === 'failed';
  const leaving = guardedSignOut.phase === 'syncing' || guardedSignOut.phase === 'leaving';
  const leavingLabel = guardedSignOut.phase === 'syncing' ? '正在同步…' : t(SIGN_OUT_LEAVING_ZH, SIGN_OUT_LEAVING_EN);
  const dialogOpen =
    guardedSignOut.phase === 'blocked' ||
    (guardedSignOut.origin === 'dialog' && (guardedSignOut.phase === 'leaving' || leaveFailed));

  const liveWeights = excludePending(weight.records ?? [], weight.pendingDeleteIds ?? new Set());
  const liveTrainingSets = excludePending(training?.sets ?? [], training?.pendingDeleteIds ?? new Set());
  const liveStudyRecords = excludePending(study?.records ?? [], study?.pendingDeleteIds ?? new Set());

  async function onSave() {
    setSaving(true);
    setError(null);
    try {
      await saveDaySwitch(value);
      setDraft(null);
      showToast({ text: '已保存' });
    } catch (saveError) {
      setError(
        saveError instanceof Error && saveError.message.includes('04:00')
          ? saveError.message
          : '保存失败，请重试',
      );
    } finally {
      setSaving(false);
    }
  }

  async function onExportLocalBackup() {
    const [{ exportPersonalBackupPayload }, { backupFilename }] = await Promise.all([
      import('@/features/studio'),
      import('@/core/data-export'),
    ]);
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
        showToast({ text: `✓ 已导出全量备份 ${filename}` });
        return;
      } catch {
        // Fall through to clipboard or Share API
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(json);
        showToast({ text: '✓ 已复制全量 JSON 备份到剪贴板' });
        return;
      }
    }

    try {
      await Share.share({ title: filename, message: json });
    } catch {
      showToast({ text: '导出未完成，请重试', tone: 'error' });
    }
  }

  if (leaveFailed) {
    // The cleanup failed: nothing of the account is shown, only the failure line and 「重试」 (Hazel). From the
    // dialog the dialog stays, with the same line and 「重试」.
    return (
      <Screen>
        <Content width="wide" inset={inset}>
          <ScreenHeader kicker="我的" title={brand.displayName} />
          {guardedSignOut.origin === 'me' ? (
            <SignOutFailedNotice retrying={guardedSignOut.retrying} onRetry={guardedSignOut.retry} />
          ) : null}
        </Content>
        {guardedSignOut.origin === 'dialog' ? (
          <Dialog visible title={t('退出登录', 'Sign out')} body={t(SIGN_OUT_FAILED_ZH, SIGN_OUT_FAILED_EN)} onClose={() => undefined}>
            <InteractionLockProvider value={false}>
              <Button label={t('重试', 'Retry')} variant="secondary" fill loading={guardedSignOut.retrying} onPress={guardedSignOut.retry} />
            </InteractionLockProvider>
          </Dialog>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        <AvatarPicker />
        <ScreenHeader kicker="我的" title={brand.displayName} />
        <StudioEntry />
        <Card>
          <Stack gap="md">
            <Text variant="heading">账户与记账偏好</Text>
            <Field
              label="邮箱"
              value={localAccount ? '未登录 · 数据仅存本机' : (session?.email ?? '未登录')}
            />
            <Field
              label="当前时区"
              value={timeZone}
              hint="每条记录写下当时的时区。之后换城市，旧记录的归属日不变。"
            />
            <TextField
              label="日切时间"
              value={value}
              onChangeText={setDraft}
              placeholder="04:00"
              helper="默认 04:00。改了只影响之后的新记录，已经记下的归属日不会变。"
              error={error}
            />
            <Button label="保存" onPress={() => void onSave()} loading={saving} loadingLabel="保存中…" />
            {/* The install hint never shows behind the sign-out question. */}
            {hint && !dialogOpen ? <Field label="添加到主屏幕" value={hint} /> : null}
          </Stack>
        </Card>
        <SettingsCard />
        {Platform.OS === 'web' ? <RemindersCard /> : null}
        <Button label="隐私政策" variant="ghost" onPress={() => router.push('/privacy')} />

        <StudioSectionToggle
          title="全量备份同步 · 快捷键协议与穿戴直连"
          expanded={studioExpanded}
          onToggle={() => setStudioExpanded((prev) => !prev)}
        />
        {studioExpanded ? (
          <Suspense fallback={<StudioLoadingFallback />}>
            <LazyMeStudioPanel
              timeZone={timeZone}
              daySwitch={daySwitch}
              liveWeights={liveWeights}
              liveTrainingSets={liveTrainingSets}
              liveStudyRecords={liveStudyRecords}
              onSaveWeight={(kg) => weight.saveWeight(kg)}
            />
          </Suspense>
        ) : null}

        <Stack gap="lg">
          {__DEV__ && localAccount ? (
            <Button label="退出本地模式" variant="secondary" onPress={() => setConfirmLeaveLocal(true)} />
          ) : (
            <>
              <Button
                label="退出登录"
                variant="secondary"
                // Disabled from the tap (interaction lock); the spinner only after 300 ms (Hazel).
                loading={leaving && guardedSignOut.origin === 'me' && guardedSignOut.slow}
                loadingLabel={leavingLabel}
                onPress={guardedSignOut.start}
              />
              <Button label="删除账号" variant="ghost" tone="danger" onPress={() => router.push('/account/delete')} />
            </>
          )}
        </Stack>
        {__DEV__ && localAccount ? (
          <>
            <Dialog
              visible={confirmLeaveLocal && !confirmClearLocal}
              title="退出本地模式？"
              body="你的记录目前只存在这台设备上。"
              onClose={() => setConfirmLeaveLocal(false)}
            >
              <Button
                label="保留在本机"
                fill
                onPress={() => {
                  setConfirmLeaveLocal(false);
                  void leaveLocalMode();
                }}
              />
              <Button
                label="清除本机数据"
                variant="ghost"
                tone="danger"
                onPress={() => setConfirmClearLocal(true)}
              />
              <Button label="取消" variant="ghost" onPress={() => setConfirmLeaveLocal(false)} />
            </Dialog>
            <Dialog
              visible={confirmClearLocal}
              title="清除这台设备上的数据？"
              body="体重、训练和学习记录会从这台设备上删除，无法恢复。需要的话，请先导出 JSON 备份。"
              onClose={() => {
                setConfirmClearLocal(false);
                setConfirmLeaveLocal(false);
              }}
            >
              <Button label="导出备份" variant="secondary" fill onPress={() => void onExportLocalBackup()} />
              <Button
                label="取消"
                variant="ghost"
                onPress={() => {
                  setConfirmClearLocal(false);
                  setConfirmLeaveLocal(false);
                }}
              />
              <Button
                label="清除"
                variant="danger"
                fill
                loading={signingOut}
                onPress={() => {
                  setSigningOut(true);
                  void clearLocalModeData()
                    .then(() => {
                      showToast({ text: '本机数据已清除' });
                    })
                    .finally(() => setSigningOut(false));
                }}
              />
            </Dialog>
          </>
        ) : null}
      </Content>
      {/* Outside the scroll content, at the screen root. Esc and the backdrop both mean 「先不退出」.
          Nothing is dropped without the danger button. */}
      {dialogOpen ? (
        <Dialog visible title={unsynced.title} body={unsynced.body} onClose={guardedSignOut.keep}>
          <Button label={unsynced.keep} variant="secondary" fill onPress={guardedSignOut.keep} />
          <Button
            label={unsynced.discard}
            variant="ghost"
            tone="danger"
            loading={guardedSignOut.phase === 'leaving' && guardedSignOut.slow}
            loadingLabel={t(SIGN_OUT_LEAVING_ZH, SIGN_OUT_LEAVING_EN)}
            onPress={guardedSignOut.discard}
          />
        </Dialog>
      ) : null}
    </Screen>
  );
}

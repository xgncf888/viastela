import { useRef, useState, useSyncExternalStore } from 'react';
import { type GestureResponderEvent, type LayoutChangeEvent, View } from 'react-native';

import {
  DEFAULT_LEDGER_BOOKS,
  evaluateAmountExpression,
  getLedgerBookMeta,
  getLedgerCategoryMeta,
  getOwnerBadgeMeta,
  LEDGER_ACCOUNTS,
  LEDGER_CATEGORIES,
  type LedgerAccountId,
  type LedgerBookId,
  type LedgerCategoryId,
  type LedgerEntryKind,
  type LedgerOwnerId,
  parseQuickBookkeepingInput,
  QUICK_LEDGER_PRESETS,
  type QuickLedgerPreset,
} from '@/core/bookkeeping';
import { createId } from '@/core/id';
import { computeLocalDay, currentTimeZone } from '@/core/local-day';
import { POMODORO_PRESETS, startPomodoroFocus } from '@/core/pomodoro';
import {
  computeMinuteFromPointerRatio,
  formatMinuteOfDay,
  normalizeDragMinuteRange,
  nudgeMinuteRange,
} from '@/core/time-block-tracker';
import { timelineSaveNotice } from '@/core/timeline-errors';
import { MOOD_LABELS, normalizeJournalDraft, validateJournal } from '@/core/timeline-journal';
import {
  addLedgerTransaction,
  readBookkeepingState,
  subscribeBookkeepingStore,
} from '@/data/bookkeeping';
import { recordPledgeReward } from '@/data/life-gamification';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import { addTimeBlock, readActiveTimer, writeActiveTimer } from '@/data/time-block-tracker';
import { saveJournal } from '@/data/timeline';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { ChipGroup } from '@/ui/ChipGroup';
import { Row, Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { TextField } from '@/ui/TextField';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { showToast } from '@/ui/toast';
import { CockpitPillButton, TagChip } from '@/ui/WorkbenchPills';

ensureStudioSyncRegistered();

export default function RecordStudioTabs({
  mode,
  daySwitch,
  accountingDay,
  onSaved,
}: {
  mode: 'block' | 'ledger';
  daySwitch: string;
  accountingDay: string;
  onSaved: () => void;
}) {
  const { color } = useTheme();
  const bkState = useSyncExternalStore(
    subscribeBookkeepingStore,
    readBookkeepingState,
    readBookkeepingState,
  );
  const bkPresets = bkState.quickPresets ?? QUICK_LEDGER_PRESETS;
  const bkBooks = bkState.ledgerBooks && bkState.ledgerBooks.length > 0 ? bkState.ledgerBooks : DEFAULT_LEDGER_BOOKS;

  const [bkSmartInput, setBkSmartInput] = useState('');
  const [bkKind, setBkKind] = useState<LedgerEntryKind>('expense');
  const [bkCategory, setBkCategory] = useState<LedgerCategoryId>('dining');
  const [bkAccount, setBkAccount] = useState<LedgerAccountId>('wechat');
  const [bkOwner, setBkOwner] = useState<LedgerOwnerId>('me');
  const [bkLedgerId, setBkLedgerId] = useState<LedgerBookId>('ledger-daily');
  const [bkAmount, setBkAmount] = useState('');
  const [bkNote, setBkNote] = useState('');
  const [bkError, setBkError] = useState<string | null>(null);

  const [blockBody, setBlockBody] = useState('');
  const [blockMood, setBlockMood] = useState<number | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [blockSaving, setBlockSaving] = useState(false);
  const [blockRange, setBlockRange] = useState<{ startMinute: number; endMinute: number }>(() => {
    const now = new Date();
    const endMin = Math.max(1, Math.min(1440, now.getHours() * 60 + now.getMinutes()));
    const startMin = Math.max(0, endMin - 30);
    return { startMinute: startMin, endMinute: endMin };
  });

  const blockTrackWidthRef = useRef<number>(300);
  const blockDragAnchorRef = useRef<number | null>(null);
  const blockId = useRef<string | null>(null);

  function handleBlockScrub(evt: GestureResponderEvent, isStart: boolean) {
    const activeHour = Math.min(23, Math.floor(blockRange.startMinute / 60));
    const locX = evt.nativeEvent.locationX ?? 0;
    const ratio = Math.max(0, Math.min(1, locX / Math.max(1, blockTrackWidthRef.current)));
    const minute = computeMinuteFromPointerRatio(activeHour, ratio, 1);
    if (isStart) {
      blockDragAnchorRef.current = minute;
      const next = normalizeDragMinuteRange(minute, minute + 15, 1);
      setBlockRange({ startMinute: next.startMinute, endMinute: next.endMinute });
    } else if (blockDragAnchorRef.current !== null) {
      const next = normalizeDragMinuteRange(blockDragAnchorRef.current, minute, 1);
      setBlockRange({ startMinute: next.startMinute, endMinute: next.endMinute });
    }
  }

  async function onSaveBlock() {
    const tz = currentTimeZone();
    const today = computeLocalDay(new Date(), tz, daySwitch);
    const draft = { body: blockBody, entryDay: today, mood: blockMood, tags: ['时间块'] };
    const invalid = validateJournal(draft, today);
    if (invalid) {
      setBlockError(invalid);
      return;
    }
    const normalized = normalizeJournalDraft(draft);
    if (!blockId.current) blockId.current = createId();
    setBlockSaving(true);
    setBlockError(null);
    try {
      await saveJournal({
        id: blockId.current,
        body: normalized.body,
        entryDay: normalized.entryDay,
        tz,
        mood: normalized.mood,
        tags: [...normalized.tags],
      });
      addTimeBlock({
        localDay: normalized.entryDay,
        startMinute: blockRange.startMinute,
        endMinute: Math.max(blockRange.startMinute + 1, blockRange.endMinute),
        category: 'deep-work',
        title: normalized.body,
        goalId: null,
        note: null,
      });
      showToast({
        text: `已切入 1m 时间块：${formatMinuteOfDay(blockRange.startMinute)}–${formatMinuteOfDay(blockRange.endMinute)} (${blockRange.endMinute - blockRange.startMinute}m)`,
      });
      onSaved();
    } catch (saveError) {
      const notice = timelineSaveNotice(saveError);
      setBlockError(notice.message);
    } finally {
      setBlockSaving(false);
    }
  }

  function onSaveQuickLedgerPreset(preset: QuickLedgerPreset) {
    if (preset.isFixedPrice) {
      const owner = preset.owner ?? bkOwner;
      const ledgerId = preset.ledgerId ?? bkLedgerId;
      addLedgerTransaction({
        kind: 'expense',
        amountCny: preset.amountCny,
        categoryId: preset.categoryId,
        accountId: preset.accountId,
        owner,
        ledgerId,
        note: preset.zh,
        localDay: accountingDay,
      });
      recordPledgeReward(`闪记：${preset.zh}`, accountingDay, 10);
      const ownerMeta = getOwnerBadgeMeta(owner, bkState.coupleProfile);
      showToast({ text: `✓ 已入账 [${ownerMeta.zh}]：${preset.zh} -¥${preset.amountCny}` });
      onSaved();
      return;
    }
    setBkKind('expense');
    setBkCategory(preset.categoryId);
    setBkAccount(preset.accountId);
    if (preset.owner) setBkOwner(preset.owner);
    if (preset.ledgerId) setBkLedgerId(preset.ledgerId);
    setBkNote(preset.zh);
    setBkError(null);
  }

  function onSaveQuickLedger() {
    if (bkSmartInput.trim()) {
      const parsed = parseQuickBookkeepingInput(bkSmartInput, bkCategory, bkAccount, bkOwner);
      if (!parsed) {
        setBkError('请输入包含金额的内容，例如「瑞幸拿铁 18 微信」');
        return;
      }
      const { added } = addLedgerTransaction({
        ...parsed,
        ledgerId: bkLedgerId,
        localDay: accountingDay,
      });
      recordPledgeReward(`记账打卡：${parsed.note}`, accountingDay, 10);
      const cat = getLedgerCategoryMeta(parsed.categoryId);
      const book = getLedgerBookMeta(added.ledgerId, bkBooks);
      showToast({
        text: `✓ 已入账 [${book.zh}]：${cat.zh} · ${parsed.note} ${parsed.kind === 'expense' ? '-' : '+'}¥${parsed.amountCny.toFixed(2)}`,
      });
      onSaved();
      return;
    }
    const amt = evaluateAmountExpression(bkAmount);
    if (!amt || amt <= 0) {
      setBkError('请输入有效金额或算式（如 35+18）');
      return;
    }
    const cat = getLedgerCategoryMeta(bkCategory);
    const cleanNote = bkNote.trim() || cat.zh;
    const { added } = addLedgerTransaction({
      kind: bkKind,
      amountCny: amt,
      categoryId: bkCategory,
      accountId: bkAccount,
      owner: bkOwner,
      ledgerId: bkLedgerId,
      note: cleanNote,
      localDay: accountingDay,
    });
    recordPledgeReward(`记账打卡：${cleanNote}`, accountingDay, 10);
    const book = getLedgerBookMeta(added.ledgerId, bkBooks);
    showToast({
      text: `✓ 已入账 [${book.zh}]：${cleanNote} ${bkKind === 'expense' ? '-' : '+'}¥${amt.toFixed(2)}`,
    });
    onSaved();
  }

  if (mode === 'ledger') {
    return (
      <Stack gap="ms">
        <Stack gap="xs">
          <Text variant="caption" tone="muted">
            常用品快记（绿标固定价点击直接入账并关闭，其他点击自动带入分类并填金额）
          </Text>
          <Row gap="xs" wrap>
            {bkPresets.map((preset) => (
              <CockpitPillButton
                key={preset.id}
                label={
                  preset.isFixedPrice
                    ? `[${preset.icon}] ${preset.zh} ¥${preset.amountCny}`
                    : `[${preset.icon}] ${preset.zh} · 填金额`
                }
                active={Boolean(preset.isFixedPrice) || bkNote === preset.zh}
                onPress={() => onSaveQuickLedgerPreset(preset)}
              />
            ))}
          </Row>
        </Stack>
        <TextField
          label="一句话智能记账（选填，输入后回车直接入账）"
          value={bkSmartInput}
          onChangeText={(next) => {
            setBkSmartInput(next);
            setBkError(null);
          }}
          onSubmitEditing={onSaveQuickLedger}
          returnKeyType="done"
          placeholder="例如：瑞幸冰美式 18 微信 / 老婆买奶茶 22"
        />
        <Row gap="sm" align="start">
          <View style={{ flex: 1 }}>
            <TextField
              label="金额（¥，支持算式如 35+18）"
              value={bkAmount}
              onChangeText={(next) => {
                setBkAmount(next);
                setBkError(null);
              }}
              onSubmitEditing={onSaveQuickLedger}
              returnKeyType="done"
              placeholder="例如 36"
              keyboardType="decimal-pad"
              error={bkError}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label="备注"
              value={bkNote}
              onChangeText={(next) => {
                setBkNote(next);
                setBkError(null);
              }}
              onSubmitEditing={onSaveQuickLedger}
              returnKeyType="done"
              placeholder="如：午餐 / 地铁"
            />
          </View>
        </Row>
        <Stack gap="xs">
          <Text variant="caption">所属账本与收支类型</Text>
          <Row gap="xs" wrap>
            <Chip
              label="支出"
              selected={bkKind === 'expense'}
              onPress={() => {
                setBkKind('expense');
                setBkCategory('dining');
              }}
            />
            <Chip
              label="收入"
              selected={bkKind === 'income'}
              onPress={() => {
                setBkKind('income');
                setBkCategory('salary');
              }}
            />
            {bkBooks.map((b) => (
              <Chip
                key={b.id}
                label={`[${b.icon}] ${b.zh}`}
                selected={bkLedgerId === b.id}
                onPress={() => setBkLedgerId(b.id)}
              />
            ))}
          </Row>
        </Stack>
        <Stack gap="xs">
          <Text variant="caption">分类与支付账户</Text>
          <ChipGroup>
            {LEDGER_CATEGORIES.filter((c) => c.kind === bkKind).map((cat) => (
              <Chip
                key={cat.id}
                label={`[${cat.icon}] ${cat.zh}`}
                selected={bkCategory === cat.id}
                onPress={() => setBkCategory(cat.id)}
              />
            ))}
          </ChipGroup>
          <Row gap="xs" wrap>
            {LEDGER_ACCOUNTS.map((acc) => (
              <Chip
                key={acc.id}
                label={acc.zh}
                selected={bkAccount === acc.id}
                onPress={() => setBkAccount(acc.id)}
              />
            ))}
            {(['me', 'partner', 'shared'] as const).map((ownerId) => {
              const om = getOwnerBadgeMeta(ownerId, bkState.coupleProfile);
              return (
                <Chip
                  key={ownerId}
                  label={`归属:${om.zh}`}
                  selected={bkOwner === ownerId}
                  onPress={() => setBkOwner(ownerId)}
                />
              );
            })}
          </Row>
        </Stack>
        <Button label="保存账单" fill onPress={onSaveQuickLedger} />
      </Stack>
    );
  }

  const blockSpanMins = Math.max(1, blockRange.endMinute - blockRange.startMinute);
  const activeSheetHour = Math.min(23, Math.floor(blockRange.startMinute / 60));
  const hourStartMin = activeSheetHour * 60;
  const selLeftPct = Math.max(0, Math.min(100, ((blockRange.startMinute - hourStartMin) / 60) * 100));
  const selWidthPct = Math.max(3, Math.min(100 - selLeftPct, (blockSpanMins / 60) * 100));

  return (
    <Stack gap="ms">
      <Stack gap="xs">
        <Text variant="caption" tone="muted">
          一键开启番茄倒计时（开启后在今日页实时跳秒，到点自动写入时间块与学习记录）
        </Text>
        <Row gap="xs" wrap>
          {POMODORO_PRESETS.map((preset) => (
            <CockpitPillButton
              key={preset.id}
              label={`🍅 ${preset.labelZh}`}
              onPress={() => {
                const focusTitle = blockBody.trim() || '番茄专注';
                const next = startPomodoroFocus(readActiveTimer(), {
                  focusMinutes: preset.focusMinutes,
                  shortBreakMinutes: preset.shortBreakMinutes,
                  longBreakMinutes: preset.longBreakMinutes,
                  title: focusTitle,
                  category: 'study',
                  localDay: accountingDay,
                  nowMs: Date.now(),
                });
                writeActiveTimer(next);
                showToast({ text: `🍅 已开启 ${preset.focusMinutes} 分钟专注：${focusTitle}` });
                onSaved();
              }}
            />
          ))}
        </Row>
      </Stack>
      <Row justify="between" align="center" wrap>
        <Text variant="heading">1 分钟时间块快切</Text>
        <TagChip
          label={`${formatMinuteOfDay(blockRange.startMinute)}–${formatMinuteOfDay(blockRange.endMinute)} (${blockSpanMins}m · 1m粒度)`}
          tone="owner"
        />
      </Row>
      <Text variant="caption" tone="muted">
        完整时间块排程即将推出，现在可以直接按 1 分钟粒度拖动选择或单手微调起止时间，并同步到 24H 时间轴与时间线。
      </Text>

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
        <Row justify="between" align="center" wrap>
          <Text variant="caption" style={{ fontFamily: theme.fontFamily.mono }}>
            {`当前小时轨 ${String(activeSheetHour).padStart(2, '0')}:00–${String(activeSheetHour).padStart(2, '0')}:59（按住横条左右拖动精确到 1m）`}
          </Text>
          <Row gap="xs" align="center">
            <CockpitPillButton
              label="◀ -1h"
              onPress={() =>
                setBlockRange((prev) =>
                  nudgeMinuteRange(prev.startMinute, prev.endMinute, 'both', -60),
                )
              }
            />
            <CockpitPillButton
              label="+1h ▶"
              onPress={() =>
                setBlockRange((prev) =>
                  nudgeMinuteRange(prev.startMinute, prev.endMinute, 'both', 60),
                )
              }
            />
          </Row>
        </Row>

        <View
          onLayout={(e: LayoutChangeEvent) => {
            blockTrackWidthRef.current = e.nativeEvent.layout.width;
          }}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(evt) => handleBlockScrub(evt, true)}
          onResponderMove={(evt) => handleBlockScrub(evt, false)}
          onResponderRelease={() => {
            blockDragAnchorRef.current = null;
          }}
          style={{
            height: theme.layout.controlMini,
            borderRadius: theme.radius.sm,
            backgroundColor: color.pill,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${selLeftPct}%`,
              width: `${selWidthPct}%`,
              backgroundColor: color.accentSoft,
              borderWidth: theme.border.width,
              borderColor: color.accent,
              borderRadius: theme.radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              variant="caption"
              style={{ fontFamily: theme.fontFamily.mono, color: color.accent }}
            >
              {`${formatMinuteOfDay(blockRange.startMinute)}–${formatMinuteOfDay(blockRange.endMinute)}`}
            </Text>
          </View>
        </View>

        <Row justify="between" align="center" gap="xs" wrap>
          <Row gap="xs" align="center" wrap>
            <Text variant="caption" tone="muted">
              起点:
            </Text>
            <CockpitPillButton
              label="-5m"
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'start', -5))
              }
            />
            <CockpitPillButton
              label="-1m"
              active
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'start', -1))
              }
            />
            <CockpitPillButton
              label="+1m"
              active
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'start', 1))
              }
            />
            <CockpitPillButton
              label="+5m"
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'start', 5))
              }
            />
          </Row>

          <Row gap="xs" align="center" wrap>
            <Text variant="caption" tone="muted">
              终点:
            </Text>
            <CockpitPillButton
              label="-5m"
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'end', -5))
              }
            />
            <CockpitPillButton
              label="-1m"
              active
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'end', -1))
              }
            />
            <CockpitPillButton
              label="+1m"
              active
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'end', 1))
              }
            />
            <CockpitPillButton
              label="+5m"
              onPress={() =>
                setBlockRange((p) => nudgeMinuteRange(p.startMinute, p.endMinute, 'end', 5))
              }
            />
          </Row>
        </Row>
      </View>

      <TextField
        label="内容"
        value={blockBody}
        onChangeText={(next) => {
          setBlockBody(next);
          setBlockError(null);
        }}
        onSubmitEditing={() => void onSaveBlock()}
        returnKeyType="done"
        placeholder="记下刚才专注做的事或此刻想法"
        autoFocus
        error={blockError}
      />
      <Stack gap="xs">
        <Text variant="caption">状态（选填）</Text>
        <ChipGroup segmented>
          {MOOD_LABELS.map((label, index) => {
            const moodValue = index + 1;
            return (
              <Chip
                key={label}
                label={label}
                selected={blockMood === moodValue}
                onPress={() => {
                  setBlockMood(blockMood === moodValue ? null : moodValue);
                  setBlockError(null);
                }}
              />
            );
          })}
        </ChipGroup>
      </Stack>
      <Button label="保存" fill loading={blockSaving} onPress={() => void onSaveBlock()} />
    </Stack>
  );
}

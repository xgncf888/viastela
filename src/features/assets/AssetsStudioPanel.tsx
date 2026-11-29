import { useEffect, useState } from 'react';

import {
  computeAccountBalances,
  computeMultiLedgerPoolBreakdown,
  computeWealthGoalTrajectory,
} from '@/core/bookkeeping';
import { civilLocalDay } from '@/core/local-day';
import { readBookkeepingState, subscribeBookkeepingStore } from '@/data/bookkeeping';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Divider, Row, Stack } from '@/ui/layout';
import { MarketPulseBoard } from '@/ui/MarketPulseBoard';
import { MaskedAmount } from '@/ui/MaskedAmount';
import { Text } from '@/ui/Text';

export default function AssetsStudioPanel({
  masked,
  timeZone,
  holdingSymbols,
  onSyncMonthlyCashflowToAssumptions,
}: {
  masked: boolean;
  timeZone: string;
  holdingSymbols?: string[];
  onSyncMonthlyCashflowToAssumptions?: (monthlyNetUsd: number) => Promise<void>;
}) {
  const [ledgerState, setLedgerState] = useState(readBookkeepingState);

  useEffect(() => {
    return subscribeBookkeepingStore(() => {
      setLedgerState(readBookkeepingState());
    });
  }, []);

  const currentYearMonth = civilLocalDay(new Date(), timeZone).slice(0, 7);
  const wallets = computeAccountBalances(
    ledgerState.transactions,
    ledgerState.accountInitialBalances,
  );
  const walletTotalCny = wallets.reduce((sum, w) => sum + w.balanceCny, 0);
  const pool = computeMultiLedgerPoolBreakdown(ledgerState, currentYearMonth);
  const traj = computeWealthGoalTrajectory({
    wealthPlan: ledgerState.wealthPlan,
    recurringRules: ledgerState.recurringRules,
    fallbackMonthlyIncomeCny: pool.pooledMonthIncomeCny || 30000,
  });
  const liquidPlusSavedCny = Math.round(walletTotalCny + ledgerState.wealthPlan.currentSavedCny);
  const estimatedMonthlyUsd = Math.max(
    100,
    Math.round((Math.max(0, pool.pooledNetCashflowCny) || traj.monthlyInvestCny) / 7.2),
  );

  return (
    <Stack gap="md">
      <Card>
        <Stack gap="xs">
          <Row justify="between" align="center" gap="sm" wrap>
            <Text variant="heading">人民币账本资金池与四大账户实时结余（¥ CNY）</Text>
            <Row gap="xs" align="center" wrap>
              <Text variant="caption" tone="muted">
                {`已合池 ${pool.items.filter((i) => i.book.includeInPool).length}/${pool.items.length} 个账本`}
              </Text>
              {onSyncMonthlyCashflowToAssumptions ? (
                <Button
                  label={`⇄ 同步月储蓄 ($${estimatedMonthlyUsd}/月) 至预测曲线`}
                  variant="secondary"
                  size="mini"
                  onPress={() => void onSyncMonthlyCashflowToAssumptions(estimatedMonthlyUsd)}
                />
              ) : null}
            </Row>
          </Row>
          <Divider />
          <Row justify="between" align="center" gap="sm" wrap>
            <Text variant="label">记账账户 + 定投本金合计</Text>
            <MaskedAmount
              text={`¥${liquidPlusSavedCny.toLocaleString('en-US')}`}
              masked={masked}
              variant="heading"
            />
          </Row>
          <Row justify="between" align="center" gap="sm" wrap>
            {wallets.map((w) => (
              <Text key={w.account.id} variant="caption" tone="muted">
                {`${w.account.zh}: ¥${w.balanceCny.toLocaleString('en-US')}`}
              </Text>
            ))}
          </Row>
          <Text variant="muted">
            {`多账本合池月净流 (${currentYearMonth}) ${pool.pooledNetCashflowCny >= 0 ? '+' : ''}¥${pool.pooledNetCashflowCny.toLocaleString('en-US')} · 定投 ${traj.investRatePct}% 预计 ${traj.estimatedGoalYearMonth} 达成 ¥${Math.round(traj.targetWealthCny / 10000)}万目标`}
          </Text>
        </Stack>
      </Card>
      <MarketPulseBoard holdingSymbols={holdingSymbols} />
    </Stack>
  );
}

import { Fragment, useEffect, useState } from 'react';

import {
  getLedgerAccountMeta,
  getLedgerBookMeta,
  getLedgerCategoryMeta,
  getOwnerBadgeMeta,
} from '@/core/bookkeeping';
import type { TimelineFilter } from '@/core/timeline-page';
import { readBookkeepingState, subscribeBookkeepingStore } from '@/data/bookkeeping';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Divider, Row, Stack } from '@/ui/layout';
import { MaskedAmount } from '@/ui/MaskedAmount';
import { Text } from '@/ui/Text';
import { TimeBlockMasteryHub } from '@/ui/TimeBlockMasteryHub';
import { TimelineItem } from '@/ui/TimelineItem';

export default function TimelineStudioPanel({
  today,
  filter,
  masked,
  visibleCount,
}: {
  today: string;
  filter: TimelineFilter;
  masked: boolean;
  visibleCount: number;
}) {
  const [ledgerState, setLedgerState] = useState(readBookkeepingState);
  const [showAllLedgerTx, setShowAllLedgerTx] = useState(false);

  useEffect(() => {
    return subscribeBookkeepingStore(() => {
      setLedgerState(readBookkeepingState());
    });
  }, []);

  return (
    <Stack gap="md">
      {ledgerState.transactions.length > 0 ? (
        <Card>
          <Row justify="between" align="center" wrap gap="md">
            <Stack gap="xs">
              <Text variant="caption" tone="muted">
                多账本流水笔数
              </Text>
              <Text variant="heading">{`${ledgerState.transactions.length} 笔记录`}</Text>
            </Stack>
            <Stack gap="xs">
              <Text variant="caption" tone="muted">
                累计支出 (CNY)
              </Text>
              <MaskedAmount
                text={`-¥${ledgerState.transactions
                  .filter((t) => t.kind === 'expense')
                  .reduce((acc, t) => acc + t.amountCny, 0)
                  .toFixed(2)}`}
                masked={masked}
                variant="heading"
              />
            </Stack>
            <Stack gap="xs">
              <Text variant="caption" tone="muted">
                累计入账 (CNY)
              </Text>
              <MaskedAmount
                text={`+¥${ledgerState.transactions
                  .filter((t) => t.kind !== 'expense')
                  .reduce((acc, t) => acc + t.amountCny, 0)
                  .toFixed(2)}`}
                masked={masked}
                variant="heading"
                tone="moss"
              />
            </Stack>
            <Stack gap="xs">
              <Text variant="caption" tone="muted">
                活跃账本与日志
              </Text>
              <Text variant="heading">{`${ledgerState.ledgerBooks?.length ?? 0} 账本 · ${visibleCount} 日志`}</Text>
            </Stack>
          </Row>
        </Card>
      ) : null}

      {(filter === 'all' || filter === 'money') && ledgerState.transactions.length > 0 ? (
        <Card>
          <Stack gap="xs">
            <Row justify="between" align="center" gap="sm" wrap>
              <Text variant="heading">记账流水与多账本动态（¥ CNY）</Text>
              <Button
                label={showAllLedgerTx ? '收起流水' : '展开全部'}
                variant="secondary"
                size="mini"
                accessibilityLabel={showAllLedgerTx ? '收起流水' : '展开全部'}
                onPress={() => setShowAllLedgerTx((prev) => !prev)}
              />
            </Row>
            <Divider />
            {ledgerState.transactions.slice(0, showAllLedgerTx ? 30 : 5).map((tx, idx) => {
              const cat = getLedgerCategoryMeta(tx.categoryId);
              const acc = getLedgerAccountMeta(tx.accountId);
              const book = getLedgerBookMeta(tx.ledgerId, ledgerState.ledgerBooks);
              const owner = getOwnerBadgeMeta(tx.owner, ledgerState.coupleProfile);
              const amountStr = `${tx.kind === 'expense' ? '-' : '+'}¥${tx.amountCny.toFixed(2)}`;
              return (
                <Fragment key={tx.id}>
                  {idx > 0 ? <Divider /> : null}
                  <TimelineItem
                    title={`[${book.zh} · ${owner.zh}] ${tx.note}`}
                    detail={<MaskedAmount text={`${cat.zh} · ${acc.zh} · ${amountStr}`} masked={masked} variant="muted" tone="muted" />}
                    time={tx.localDay}
                  />
                </Fragment>
              );
            })}
          </Stack>
        </Card>
      ) : null}

      {today ? <TimeBlockMasteryHub localDay={today} /> : null}
    </Stack>
  );
}

import {
  type BookkeepingState,
  DEFAULT_COUPLE_CHAT_MESSAGES,
  DEFAULT_LEDGER_BOOKS,
  type LedgerTransaction,
} from './bookkeeping';
import { countHeldDropped, isSeedChatId, mergeChats, nextChatClearedCount } from './studio-merge';

/**
 * Merging a partner's pasted sync code into the local bookkeeping state. It lives in its own file, imported only by
 * src/data/bookkeeping.ts (the lazy Studio chunk), so the merge code stays out of the first-screen bundle that
 * core/bookkeeping.ts is part of. Chats merge through core/studio-merge.ts (by id, newest 60 kept).
 */
export function mergePartnerBookkeepingState(
  local: BookkeepingState,
  incoming: Partial<BookkeepingState>,
): { merged: BookkeepingState; addedTxCount: number; addedChatCount: number } {
  const existingIds = new Set(local.transactions.map((t) => t.id));
  const incomingTx = Array.isArray(incoming.transactions) ? incoming.transactions : [];
  const newTx: LedgerTransaction[] = [];

  for (const tx of incomingTx) {
    if (!tx || typeof tx.id !== 'string' || existingIds.has(tx.id)) continue;
    existingIds.add(tx.id);
    newTx.push({
      ...tx,
      owner: tx.owner ?? 'partner',
      ledgerId: tx.ledgerId ?? 'ledger-daily',
    });
  }

  const combinedTx = [...newTx, ...local.transactions].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  // Chat: union by id, newest KEEP_LATEST kept (core/studio-merge.ts is the only place that trims)
  const localChats = local.chatMessages ?? [...DEFAULT_COUPLE_CHAT_MESSAGES];
  const incomingChats = Array.isArray(incoming.chatMessages) ? incoming.chatMessages : [];
  const mergedChats = mergeChats(localChats, incomingChats);
  const localChatIds = new Set(localChats.map((m) => m.id));
  const addedChatIds = new Set(
    mergedChats.items.filter((m) => !localChatIds.has(m.id) && !isSeedChatId(m.id)).map((m) => m.id),
  );
  const hadNoHistory = !localChats.some((m) => !isSeedChatId(m.id));
  const clearedCount = nextChatClearedCount(
    local.chatClearedCount,
    countHeldDropped(localChats, mergedChats.droppedIds),
    hadNoHistory && mergedChats.items.some((m) => !isSeedChatId(m.id)),
  );

  const localBooks = local.ledgerBooks ?? [...DEFAULT_LEDGER_BOOKS];
  const existingBookIds = new Set(localBooks.map((b) => b.id));
  const incomingBooks = Array.isArray(incoming.ledgerBooks) ? incoming.ledgerBooks : [];
  const mergedBooks = [...localBooks];
  for (const b of incomingBooks) {
    if (!b || typeof b.id !== 'string' || existingBookIds.has(b.id)) continue;
    existingBookIds.add(b.id);
    mergedBooks.push(b);
  }

  return {
    merged: {
      ...local,
      transactions: combinedTx,
      chatMessages: mergedChats.items,
      ...(clearedCount === undefined ? {} : { chatClearedCount: clearedCount }),
      ledgerBooks: mergedBooks,
    },
    addedTxCount: newTx.length,
    addedChatCount: addedChatIds.size,
  };
}

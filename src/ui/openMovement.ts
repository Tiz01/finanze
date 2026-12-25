import { isTrade } from '../domain/trades';
import { isEntryType } from '../domain/transactions';
import type { Transaction } from '../domain/types';
import { openEditEntry } from './entryStore';
import { openEditTrade } from './tradeStore';

/** Una rettifica nasce dal confronto con la banca: si può solo eliminare. */
export function isEditable(transaction: Transaction): boolean {
  return isTrade(transaction) || isEntryType(transaction.type);
}

/** Apre il modulo giusto per correggere un movimento. */
export function openMovement(transaction: Transaction): void {
  if (isTrade(transaction)) openEditTrade(transaction);
  else if (isEntryType(transaction.type)) openEditEntry(transaction);
}

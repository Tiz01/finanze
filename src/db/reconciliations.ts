import { computeBalances } from '../domain/balances';
import { CATEGORY_IDS } from '../domain/categories';
import { isValidIsoDate } from '../domain/dates';
import type { IsoDate, Reconciliation, Transaction } from '../domain/types';
import { db } from './db';
import type { Undo } from './transactions';

interface ReconcileInput {
  accountId: string;
  date: IsoDate;
  realBalanceCents: number;
  /** Se il saldo non coincide, registra la differenza come rettifica. */
  createAdjustment: boolean;
  /** Se la differenza sono soldi spostati da o verso un altro conto, registra invece il trasferimento. */
  transferAccountId?: string;
}

/** Registra il saldo letto dalla banca. Il calcolo avviene qui, sui dati del momento. */
export async function reconcileAccount(input: ReconcileInput): Promise<Undo> {
  const { accountId, date, realBalanceCents, createAdjustment, transferAccountId } = input;
  if (!isValidIsoDate(date)) throw new Error('Data non valida');
  if (!Number.isSafeInteger(realBalanceCents)) throw new Error('Saldo non valido');

  return db.transaction('rw', db.accounts, db.transactions, db.reconciliations, async () => {
    const account = await db.accounts.get(accountId);
    if (!account) throw new Error('Il conto non esiste più');
    if (date < account.initialBalanceDate) throw new Error('La data è precedente al saldo iniziale del conto');

    const movements = await db.transactions
      .where('accountId')
      .equals(accountId)
      .or('toAccountId')
      .equals(accountId)
      .toArray();
    const computed = computeBalances([account], movements, date).get(accountId) ?? 0;
    const difference = realBalanceCents - computed;
    if (difference !== 0 && !createAdjustment && !transferAccountId) throw new Error('Il saldo non coincide con quello calcolato');

    const reconciliation: Reconciliation = { id: crypto.randomUUID(), accountId, date, realBalanceCents };
    let movement: Transaction | null = null;
    if (difference !== 0) {
      const common = { id: crypto.randomUUID(), date, createdAt: new Date().toISOString() };
      if (transferAccountId) {
        const other = await db.accounts.get(transferAccountId);
        if (!other || other.id === accountId) throw new Error('Scegli un altro conto');
        const [from, to] = difference > 0 ? [other.id, accountId] : [accountId, other.id];
        movement = { ...common, type: 'trasferimento', amountCents: Math.abs(difference), accountId: from, toAccountId: to };
      } else {
        movement = {
          ...common,
          type: 'rettifica',
          amountCents: difference,
          accountId,
          categoryId: CATEGORY_IDS.nonTracciato,
          ...(account.type === 'investimento' ? { note: 'Variazione di mercato' } : {}),
        };
        reconciliation.adjustmentId = movement.id;
      }
      await db.transactions.add(movement);
    }
    await db.reconciliations.add(reconciliation);

    return () =>
      db.transaction('rw', db.transactions, db.reconciliations, async () => {
        await db.reconciliations.delete(reconciliation.id);
        if (movement) await db.transactions.delete(movement.id);
      });
  });
}

import { useMemo } from 'react';
import { useData } from '../db/DataProvider';
import { formatMicros } from '../domain/investments';
import { isTrade } from '../domain/trades';
import { reimbursedTotals } from '../domain/transactions';
import type { Account, Category, Holding, Transaction } from '../domain/types';
import { useMoney, type Money } from './money';

function amountView(transaction: Transaction, money: Money): { text: string; className: string } {
  switch (transaction.type) {
    case 'uscita':
      return { text: money.format(-transaction.amountCents), className: '' };
    case 'entrata':
      return { text: money.formatSigned(transaction.amountCents), className: 'text-positive' };
    case 'trasferimento':
      return { text: money.format(transaction.amountCents), className: 'text-muted' };
    case 'rettifica':
    case 'vendita':
      return { text: money.formatSigned(transaction.amountCents), className: 'text-muted' };
    case 'acquisto':
      return { text: money.format(-transaction.amountCents), className: 'text-muted' };
  }
}

export interface RowLookups {
  accounts: Map<string, Account>;
  categories: Map<string, Category>;
  holdings: Map<string, Holding>;
  transactions: Map<string, Transaction>;
  refunded: Map<string, number>;
}

/** I nomi che servono a descrivere un movimento, pronti per essere cercati riga per riga. */
export function useRowLookups(): RowLookups {
  const { accounts, categories, holdings, transactions } = useData();
  return useMemo(
    () => ({
      accounts: new Map(accounts.map((account) => [account.id, account])),
      categories: new Map(categories.map((category) => [category.id, category])),
      holdings: new Map(holdings.map((holding) => [holding.id, holding])),
      transactions: new Map(transactions.map((transaction) => [transaction.id, transaction])),
      refunded: reimbursedTotals(transactions),
    }),
    [accounts, categories, holdings, transactions],
  );
}

/** Icona, nome e dettagli di un movimento. */
export function describeMovement(
  transaction: Transaction,
  lookups: RowLookups,
  formatQuotes: Money['formatQuotes'],
): { icon: string; title: string; details: string } {
  const accountName = lookups.accounts.get(transaction.accountId)?.name ?? '';
  if (isTrade(transaction)) {
    const { holdingId, priceMicros, quantityMicros } = transaction.trade;
    return {
      icon: '📊',
      title: `${transaction.type === 'acquisto' ? 'Acquisto' : 'Vendita'} ${lookups.holdings.get(holdingId)?.instrument ?? 'quote'}`,
      details: `${formatQuotes(quantityMicros)} a ${formatMicros(priceMicros, 2)} € · ${accountName}`,
    };
  }
  const category = transaction.categoryId ? lookups.categories.get(transaction.categoryId) : undefined;
  const isTransfer = transaction.type === 'trasferimento';
  return {
    icon: category?.emoji ?? '⇄',
    title: transaction.note || category?.name || (isTransfer ? 'Trasferimento' : 'Rettifica'),
    details: isTransfer
      ? `${accountName} → ${transaction.toAccountId ? (lookups.accounts.get(transaction.toAccountId)?.name ?? '') : ''}`
      : [transaction.note ? category?.name : undefined, accountName].filter(Boolean).join(' · '),
  };
}

export function TransactionRow({
  transaction,
  lookups,
  countedCents,
  onSheet = false,
}: {
  transaction: Transaction;
  lookups: RowLookups;
  /** Quanto conta nella cifra che si sta guardando, se è diverso dal suo importo o ha un altro segno. */
  countedCents?: number;
  /** In un pannello lo sfondo della riga è un altro: l'icona deve staccarsi lo stesso. */
  onSheet?: boolean;
}) {
  const money = useMoney();
  const category = transaction.categoryId ? lookups.categories.get(transaction.categoryId) : undefined;
  const { details, icon, title } = describeMovement(transaction, lookups, money.formatQuotes);
  const amount =
    countedCents === undefined
      ? amountView(transaction, money)
      : { text: money.formatSigned(countedCents), className: countedCents > 0 ? 'text-positive' : '' };

  const refunded = lookups.refunded.get(transaction.id);
  const original = transaction.reimbursesId ? lookups.transactions.get(transaction.reimbursesId) : undefined;
  const originalCategory = original?.categoryId ? lookups.categories.get(original.categoryId) : undefined;

  return (
    <div className="flex min-h-14 items-center gap-3 px-3 py-2">
      <span
        aria-hidden="true"
        style={category ? { backgroundColor: `${category.color}1f` } : undefined}
        className={`flex size-10 shrink-0 items-center justify-center rounded-full text-xl ${category ? '' : onSheet ? 'bg-surface' : 'bg-bg'}`}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        <span className="block truncate text-xs text-muted">{details}</span>
        {refunded !== undefined && (
          <span className="block truncate text-xs text-positive">Rimborsati {money.format(refunded)}</span>
        )}
        {original && (
          <span className="block truncate text-xs text-muted">
            Rimborso di: {original.note || originalCategory?.name}
          </span>
        )}
      </span>
      <span className={`shrink-0 tabular-nums ${amount.className}`}>{amount.text}</span>
    </div>
  );
}

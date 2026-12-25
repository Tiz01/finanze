import { useMemo } from 'react';
import { formatDayHeading } from '../domain/dates';
import type { CountedMovement } from '../domain/reports';
import { compareNewestFirst, groupByDay } from '../domain/transactions';
import { isEditable, openMovement } from './openMovement';
import { TransactionRow, useRowLookups } from './TransactionRow';
import { useToday } from './useToday';

/** I movimenti che formano una cifra, giorno per giorno. Toccandone uno si corregge. */
export function MovementList({ items, emptyText }: { items: CountedMovement[]; emptyText: string }) {
  const today = useToday();
  const lookups = useRowLookups();
  const cents = useMemo(() => new Map(items.map((item) => [item.transaction.id, item.cents])), [items]);
  const groups = useMemo(() => groupByDay(items.map(({ transaction }) => transaction).sort(compareNewestFirst)), [items]);

  if (groups.length === 0) return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;

  return (
    <>
      {groups.map(({ date, transactions }) => (
        <section key={date}>
          <h3 className="px-1 pt-3 pb-1.5 text-sm font-semibold text-muted">{formatDayHeading(date, today)}</h3>
          <div className="divide-y divide-line overflow-hidden rounded-2xl bg-bg">
            {transactions.map((transaction) => {
              const row = <TransactionRow transaction={transaction} lookups={lookups} countedCents={cents.get(transaction.id)} onSheet />;
              return isEditable(transaction) ? (
                <button key={transaction.id} type="button" onClick={() => openMovement(transaction)} className="block w-full text-left active:bg-line">
                  {row}
                </button>
              ) : (
                <div key={transaction.id}>{row}</div>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}

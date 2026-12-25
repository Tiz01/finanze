import type { CountedMovement } from '../domain/reports';
import { useMoney } from './money';
import { MovementList } from './MovementList';
import { Sheet } from './Sheet';

/** Cosa c'è dietro una cifra: la somma dell'elenco è la cifra che si è toccata. */
export function MovementsSheet({
  title,
  period,
  items,
  onClose,
}: {
  title: string;
  period: string;
  items: CountedMovement[];
  onClose: () => void;
}) {
  const money = useMoney();
  const totalCents = Math.abs(items.reduce((sum, { cents }) => sum + cents, 0));
  return (
    <Sheet title={title} onClose={onClose} tall showsAmounts>
      <p className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm text-muted">
          {period} · {items.length === 1 ? '1 movimento' : `${items.length} movimenti`}
        </span>
        <span className="shrink-0 text-lg font-semibold tabular-nums">{money.format(totalCents)}</span>
      </p>
      <MovementList items={items} emptyText="Nessun movimento in questo periodo." />
    </Sheet>
  );
}

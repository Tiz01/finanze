import { useState } from 'react';
import { useData } from '../db/DataProvider';
import type { BudgetProgress, BudgetStatus } from '../domain/budgets';
import { formatCents } from '../domain/money';
import { BudgetSheet } from './BudgetSheet';

// Un obiettivo non ancora raggiunto è neutro: diventa verde solo quando è raggiunto.
const TONES: Record<BudgetStatus, { fill: string; track: string }> = {
  regolare: { fill: 'bg-series-1', track: 'bg-series-1/15' },
  vicino: { fill: 'bg-warning', track: 'bg-warning/20' },
  superato: { fill: 'bg-critical', track: 'bg-critical/20' },
  'in-corso': { fill: 'bg-muted', track: 'bg-muted/20' },
  raggiunto: { fill: 'bg-good', track: 'bg-good/20' },
};

export function budgetStatusText({ budget, pot, remainingCents, status }: BudgetProgress): string {
  switch (status) {
    case 'superato':
      return `Superata di ${formatCents(-remainingCents)}`;
    case 'raggiunto':
      return pot ? 'Ci hai messo tutto' : 'Obiettivo raggiunto';
    case 'in-corso':
      return pot ? `Mancano ${formatCents(remainingCents)} da mettere` : `Mancano ${formatCents(remainingCents)}`;
    case 'vicino':
      if (remainingCents === 0) return 'Limite raggiunto';
      return pot ? `Solo ${formatCents(remainingCents)} prima del limite` : `Restano solo ${formatCents(remainingCents)}`;
    case 'regolare':
      // Con un conto suo «restano» si confonderebbe con i soldi che ci sono dentro.
      if (pot) return `Ancora ${formatCents(remainingCents)} prima del limite`;
      return budget.categoryIds.length === 0 && !budget.accountId ? 'Tocca per scegliere cosa conta' : `Restano ${formatCents(remainingCents)}`;
  }
}

// Lo stato si legge sempre anche dal testo: il colore da solo non basta.
function StatusIcon({ status }: { status: BudgetStatus }) {
  if (status === 'raggiunto') {
    return (
      <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-good" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 13l4 4L19 7" />
      </svg>
    );
  }
  if (status === 'vicino' || status === 'superato') {
    return (
      <svg viewBox="0 0 24 24" className={`size-4 shrink-0 ${status === 'vicino' ? 'text-warning' : 'text-critical'}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 4 2.5 20h19L12 4zM12 10v4M12 17h.01" />
      </svg>
    );
  }
  return null;
}

function BudgetRow({ progress, onPress }: { progress: BudgetProgress; onPress: () => void }) {
  const { budget, fill, pot, status, usedCents } = progress;
  const tone = TONES[status];
  const target = ` di ${formatCents(budget.amountCents)}`;

  return (
    <button type="button" onClick={onPress} className="block w-full px-4 py-3 text-left active:bg-bg">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{budget.name}</span>
        {pot ? (
          <span className={`shrink-0 font-semibold tabular-nums ${pot.balanceCents < 0 ? 'text-danger' : ''}`}>{formatCents(pot.balanceCents)}</span>
        ) : (
          <span className="shrink-0 text-sm tabular-nums">
            {formatCents(usedCents)} <span className="text-muted">{target}</span>
          </span>
        )}
      </span>
      {pot && (
        <span className="flex items-center justify-between gap-3 text-xs text-muted">
          <span className="flex min-w-0 items-center gap-1">
            <StatusIcon status={status} />
            {budgetStatusText(progress)}
          </span>
          <span className="shrink-0">{pot.shared ? 'sul conto' : 'nella busta'}</span>
        </span>
      )}
      <span className={`mt-1.5 block h-2 overflow-hidden rounded-[4px] ${tone.track}`} aria-hidden="true">
        <span className={`block h-full rounded-r-[4px] ${tone.fill}`} style={{ width: `${fill * 100}%` }} />
      </span>
      {pot ? (
        <span className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-muted tabular-nums">
          <span>
            Messi {formatCents(pot.paidInCents)}
            {budget.kind === 'obiettivo' && target}
          </span>
          <span>
            Spesi {formatCents(pot.spentCents)}
            {budget.kind === 'tetto' && target}
          </span>
        </span>
      ) : (
        <span className="mt-1 flex items-center gap-1 text-xs text-muted">
          <StatusIcon status={status} />
          {budgetStatusText(progress)}
        </span>
      )}
    </button>
  );
}

/** Le buste del mese. Toccandone una si vedono i movimenti che contiene, anche dei mesi passati. */
export function BudgetList({ progress }: { progress: BudgetProgress[] }) {
  const { budgets } = useData();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = budgets.find(({ id }) => id === openId);
  return (
    <>
      <div className="divide-y divide-line overflow-hidden rounded-2xl bg-surface">
        {progress.map((item) => (
          <BudgetRow key={item.budget.id} progress={item} onPress={() => setOpenId(item.budget.id)} />
        ))}
      </div>
      {open && <BudgetSheet budget={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

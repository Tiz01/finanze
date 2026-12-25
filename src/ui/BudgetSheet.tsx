import { useMemo, useState } from 'react';
import { useData } from '../db/DataProvider';
import { budgetMovements, budgetProgress } from '../domain/budgets';
import { addMonths, endOfMonth, formatMonthYear, startOfMonth } from '../domain/dates';
import type { Budget } from '../domain/types';
import { BudgetForm } from './BudgetForm';
import { Button } from './controls';
import { openNewTransfer } from './entryStore';
import { useMoney } from './money';
import { MovementList } from './MovementList';
import { PeriodStepper } from './PeriodStepper';
import { Sheet } from './Sheet';
import { StatGrid, StatTile } from './stats';
import { useToday } from './useToday';

/** Cosa è successo in una busta, mese per mese. */
export function BudgetSheet({ budget, onClose }: { budget: Budget; onClose: () => void }) {
  const money = useMoney();
  const data = useData();
  const today = useToday();
  const currentMonth = startOfMonth(today);
  const [month, setMonth] = useState(currentMonth);
  const [editing, setEditing] = useState<'edit' | 'link' | null>(null);

  const isCurrent = month >= currentMonth;
  const to = isCurrent ? today : endOfMonth(month);
  const progress = useMemo(() => budgetProgress(data.budgets, data, month, to).find((item) => item.budget.id === budget.id), [budget.id, data, month, to]);
  const items = useMemo(() => budgetMovements(budget, data, month, to), [budget, data, month, to]);
  if (!progress) return null;

  const { pot, remainingCents, usedCents } = progress;
  const target = `di ${money.format(budget.amountCents)}`;
  const isGoal = budget.kind === 'obiettivo';
  const countsOnlyExpenses = !isGoal && !budget.accountId;
  // Un obiettivo senza un conto suo vale per tutti i conti investimento: si propone il primo.
  const deposit = countsOnlyExpenses
    ? undefined
    : data.accounts.find(({ archived, id, type }) => !archived && (budget.accountId ? id === budget.accountId : type === 'investimento'));

  return (
    <>
      <Sheet title={budget.name} onClose={onClose} tall showsAmounts>
        <PeriodStepper
          label={formatMonthYear(month)}
          onPrevious={() => setMonth(addMonths(month, -1))}
          onNext={() => setMonth(addMonths(month, 1))}
          canGoNext={!isCurrent}
        />
        <div className="mt-1 rounded-2xl bg-bg">
          <StatGrid>
            {pot ? (
              <>
                <StatTile label={pot.shared ? `Sul conto ${pot.account.name}` : 'Nella busta'} value={money.format(pot.balanceCents)} hint={isCurrent ? 'Adesso' : 'A fine mese'} negative={money.isNegative(pot.balanceCents)} />
                <StatTile label="C’erano già" value={money.format(pot.openingCents)} hint="A inizio mese" />
                <StatTile label="Messi" value={money.format(pot.paidInCents)} hint={isGoal ? target : undefined} />
                <StatTile label="Spesi" value={money.format(pot.spentCents)} hint={isGoal ? undefined : target} />
              </>
            ) : (
              <>
                <StatTile label={isGoal ? 'Messi' : 'Spesi'} value={money.format(usedCents)} hint={target} />
                <StatTile label={isGoal ? 'Mancano' : 'Restano'} value={money.format(isGoal ? Math.max(0, remainingCents) : remainingCents)} negative={!isGoal && money.isNegative(remainingCents)} />
              </>
            )}
          </StatGrid>
        </div>

        <div className="mt-3 flex gap-2">
          {deposit && (
            <Button
              className="flex-1"
              onClick={() => openNewTransfer({ toAccountId: deposit.id, ...(isGoal && isCurrent && remainingCents > 0 ? { amountCents: remainingCents } : {}) })}
            >
              Aggiungi soldi
            </Button>
          )}
          <Button variant="secondary" className="flex-1" onClick={() => setEditing('edit')}>
            Modifica busta
          </Button>
        </div>

        {countsOnlyExpenses && (
          <div className="mt-3 rounded-2xl bg-bg p-4 text-sm">
            <p>
              Questa busta conta solo le spese. Se i suoi soldi stanno su un conto, collegalo: vedrai anche quanto ci metti e quanto c’è dentro.
            </p>
            <button type="button" onClick={() => setEditing('link')} className="min-h-10 font-semibold text-accent">
              Collega un conto
            </button>
          </div>
        )}

        <MovementList items={items} emptyText="Nessun movimento in questo mese." />
      </Sheet>
      {editing && <BudgetForm budget={budget} linking={editing === 'link'} onClose={() => setEditing(null)} />}
    </>
  );
}

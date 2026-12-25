import { useState } from 'react';
import { useData } from '../../db/DataProvider';
import type { Budget } from '../../domain/types';
import { routeHref } from '../../router';
import { BudgetForm } from '../../ui/BudgetForm';
import { Button, ButtonRow, ListGroup } from '../../ui/controls';
import { useMoney } from '../../ui/money';
import { Screen } from '../../ui/Screen';

export function Buste() {
  const money = useMoney();
  const { accounts, budgets, categories } = useData();
  const [editing, setEditing] = useState<Budget | 'new' | null>(null);
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));

  function describe(budget: Budget): string {
    const accountName = budget.accountId ? accountNames.get(budget.accountId) : undefined;
    if (budget.kind === 'obiettivo') return `Soldi messi su ${accountName ?? 'conti investimento'}`;
    if (accountName) return `Spese da ${accountName}`;
    if (budget.categoryIds.length === 0) return 'Nessuna categoria scelta';
    return `Spese in ${budget.categoryIds.map((id) => names.get(id) ?? '').join(', ')}`;
  }

  return (
    <Screen title="Buste" showsAmounts back={{ href: routeHref('impostazioni'), label: 'Impostazioni' }}>
      {budgets.length === 0 ? (
        <p className="pb-4 text-center text-muted">Una busta tiene d’occhio quanto metti da parte ogni mese su un conto, oppure quanto spendi.</p>
      ) : (
        <ListGroup>
          {budgets.map((budget) => (
            <ButtonRow key={budget.id} onClick={() => setEditing(budget)} detail={money.format(budget.amountCents)}>
              <span className="block truncate">{budget.name}</span>
              <span className="block truncate text-xs text-muted">{describe(budget)}</span>
            </ButtonRow>
          ))}
        </ListGroup>
      )}
      <Button className="mt-4 w-full" onClick={() => setEditing('new')}>
        Nuova busta
      </Button>
      {editing && <BudgetForm budget={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Screen>
  );
}

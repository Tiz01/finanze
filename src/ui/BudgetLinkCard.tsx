import { useMemo } from 'react';
import { dismissBudgetLink, linkBudget } from '../db/budgets';
import { useData } from '../db/DataProvider';
import { linkSuggestions } from '../domain/budgets';
import { Button } from './controls';
import { notify, notifyError } from './feedback';

/** Una busta che si chiama come un conto ma conta solo le spese: con un tocco segue anche i soldi che ci arrivano. */
export function BudgetLinkCard() {
  const { accounts, budgets, settings } = useData();
  const suggestion = useMemo(
    () => linkSuggestions(budgets, accounts, settings.dismissedLinks)[0],
    [accounts, budgets, settings.dismissedLinks],
  );
  if (!suggestion) return null;
  const { account, budget } = suggestion;

  return (
    <section className="mt-2 rounded-2xl bg-surface p-4">
      <p className="text-sm">
        La busta <span className="font-semibold">{budget.name}</span> conta solo le spese. Vuoi che si aggiorni anche quando metti soldi sul conto{' '}
        <span className="font-semibold">{account.name}</span>?
      </p>
      <div className="mt-3 flex gap-2">
        <Button
          className="flex-1"
          onClick={() => {
            linkBudget(budget.id, account.id).then((undo) => notify(`${budget.name}: busta collegata al conto`, undo), notifyError);
          }}
        >
          Sì, collega
        </Button>
        <Button
          variant="secondary"
          className="flex-1"
          onClick={() => {
            dismissBudgetLink(budget.id, account.id).then((undo) => notify('La busta resta com’è', undo), notifyError);
          }}
        >
          No
        </Button>
      </div>
    </section>
  );
}

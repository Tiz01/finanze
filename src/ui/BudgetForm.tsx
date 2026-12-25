import { useState } from 'react';
import { createBudget, deleteBudget, updateBudget } from '../db/budgets';
import { useData } from '../db/DataProvider';
import type { Budget } from '../domain/types';
import { AmountField } from './AmountField';
import { Button, Field, FieldGroup, Segmented, SelectInput, TextInput } from './controls';
import { notify } from './feedback';
import { Sheet } from './Sheet';

const KIND_OPTIONS = [
  { value: 'obiettivo', label: 'Quanto ci metto' },
  { value: 'tetto', label: 'Quanto spendo' },
] as const;

const MEASURE_OPTIONS = [
  { value: 'categorie', label: 'Categorie' },
  { value: 'conto', label: 'Un conto' },
] as const;

/** Una busta nuova o da cambiare. Con `linking` propone di seguire i soldi messi su un conto. */
export function BudgetForm({ budget, linking = false, onClose }: { budget: Budget | null; linking?: boolean; onClose: () => void }) {
  const { accounts, categories } = useData();
  const [name, setName] = useState(budget?.name ?? '');
  const [kind, setKind] = useState<Budget['kind']>(linking ? 'obiettivo' : (budget?.kind ?? 'tetto'));
  const [cents, setCents] = useState(budget?.amountCents ?? 0);
  const [selected, setSelected] = useState<string[]>(budget?.categoryIds ?? []);
  const [measure, setMeasure] = useState<'categorie' | 'conto'>(budget?.accountId ? 'conto' : 'categorie');
  const [accountId, setAccountId] = useState(budget?.accountId ?? '');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState('');

  const expenseCategories = categories.filter(
    (category) => category.kind === 'uscita' && (!category.archived || selected.includes(category.id)),
  );
  const hasInvestmentAccount = accounts.some((account) => account.type === 'investimento' && !account.archived);
  const accountOptions = accounts
    .filter((account) => !account.archived || account.id === accountId)
    .map((account) => ({ value: account.id, label: account.name }));

  const amountLabel = kind === 'tetto' ? 'Limite al mese' : 'Quanto metterci al mese';

  function toggle(categoryId: string) {
    setSelected((current) =>
      current.includes(categoryId) ? current.filter((id) => id !== categoryId) : [...current, categoryId],
    );
  }

  async function save() {
    const onAccount = kind === 'obiettivo' || measure === 'conto';
    if (onAccount && !accountId && (kind === 'tetto' || linking)) {
      setError('Scegli il conto');
      return;
    }
    const draft = { name, kind, amountCents: cents, categoryIds: selected, accountId: onAccount ? accountId : '' };
    try {
      if (budget) await updateBudget(budget.id, draft);
      else await createBudget(draft);
      notify(budget ? 'Busta aggiornata' : 'Busta creata');
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Non è stato possibile salvare');
    }
  }

  async function remove() {
    if (!budget) return;
    await deleteBudget(budget.id);
    notify('Busta eliminata');
    onClose();
  }

  return (
    <Sheet title={budget ? 'Modifica busta' : 'Nuova busta'} onClose={onClose} tall={kind === 'tetto' && measure === 'categorie'}>
      <div className="space-y-3">
        <Field label="Nome">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
        </Field>
        <FieldGroup label="Cosa vuoi tenere d’occhio">
          <Segmented options={KIND_OPTIONS} value={kind} onChange={setKind} />
        </FieldGroup>
        <Field label={amountLabel}>
          <AmountField title={amountLabel} cents={cents} onChange={setCents} />
        </Field>

        {kind === 'obiettivo' ? (
          <>
            <Field label="Su quale conto">
              <SelectInput
                value={accountId}
                onChange={setAccountId}
                options={[{ value: '', label: linking ? 'Scegli un conto' : 'Tutti i conti investimento' }, ...accountOptions]}
              />
            </Field>
            <p className="text-sm text-muted">
              {accountId || linking ? (
                'Ogni volta che metti soldi su questo conto la busta si aggiorna, e diventa verde quando ci hai messo tutto. Vedi anche quanto spendi e quanto c’è dentro.'
              ) : (
                <>
                  Si misura su quanto trasferisci verso i conti di tipo Investimento e diventa verde quando lo raggiungi.
                  {!hasInvestmentAccount && ' Non hai ancora un conto di questo tipo: puoi crearlo in Impostazioni, Conti.'}
                </>
              )}
            </p>
          </>
        ) : (
          <>
            <FieldGroup label="Cosa conta">
              <Segmented options={MEASURE_OPTIONS} value={measure} onChange={setMeasure} />
            </FieldGroup>
            {measure === 'conto' ? (
              <>
                <Field label="Conto">
                  <SelectInput
                    value={accountId}
                    onChange={setAccountId}
                    options={[{ value: '', label: 'Scegli un conto' }, ...accountOptions]}
                  />
                </Field>
                <p className="text-sm text-muted">
                  Contano tutte le uscite pagate da questo conto, qualunque sia la categoria. Vedi anche quanto ci metti e quanto c’è dentro.
                </p>
              </>
            ) : (
              <div>
                <span className="mb-1 block text-sm font-medium text-muted">Categorie che contano ({selected.length})</span>
                <div className="divide-y divide-line overflow-hidden rounded-2xl bg-bg">
                  {expenseCategories.map((category) => {
                    const checked = selected.includes(category.id);
                    return (
                      <button
                        key={category.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggle(category.id)}
                        className="flex min-h-12 w-full items-center gap-3 px-3 text-left active:bg-line"
                      >
                        <span className="text-xl" aria-hidden="true">
                          {category.emoji}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{category.name}</span>
                        <span
                          aria-hidden="true"
                          className={`flex size-6 shrink-0 items-center justify-center rounded-md border ${
                            checked ? 'border-accent bg-accent text-on-accent' : 'border-muted'
                          }`}
                        >
                          {checked && (
                            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button className="w-full" onClick={() => void save()}>
          {budget ? 'Salva' : 'Crea busta'}
        </Button>
        {budget &&
          (confirmingDelete ? (
            <Button variant="danger" className="w-full" onClick={() => void remove()}>
              Conferma eliminazione
            </Button>
          ) : (
            <Button variant="dangerOutline" className="w-full" onClick={() => setConfirmingDelete(true)}>
              Elimina busta
            </Button>
          ))}
      </div>
    </Sheet>
  );
}

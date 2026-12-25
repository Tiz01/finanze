import { useEffect, useMemo, useRef, useState } from 'react';
import { useData } from '../db/DataProvider';
import { deleteTransaction, duplicateTransaction } from '../db/transactions';
import { computeBalances } from '../domain/balances';
import { formatDayHeading, todayIso } from '../domain/dates';
import { lastVerifiedDate } from '../domain/reconcile';
import {
  compareNewestFirst,
  filterTransactions,
  groupByDay,
  isEntryType,
  PERIOD_PRESETS,
  periodRange,
  type PeriodPreset,
} from '../domain/transactions';
import type { Transaction } from '../domain/types';
import { Button, Field, ListGroup, SelectChip, TextInput } from '../ui/controls';
import { notify, notifyError, undoLastAction, useFeedback } from '../ui/feedback';
import { useMoney } from '../ui/money';
import { isEditable, openMovement } from '../ui/openMovement';
import { closeReconcile, reconcileStore, resumeReconcile } from '../ui/reconcileStore';
import { Screen } from '../ui/Screen';
import { useStore } from '../ui/store';
import { SwipeRow, type SwipeAction } from '../ui/SwipeRow';
import { TransactionRow, useRowLookups } from '../ui/TransactionRow';

const PAGE_SIZE = 150;

function ReconcileBanner() {
  const money = useMoney();
  const request = useStore(reconcileStore);
  const { accounts, transactions } = useData();
  if (!request || request.open || request.realBalanceCents === null) return null;
  const account = accounts.find((item) => item.id === request.accountId);
  if (!account) return null;

  const computed = computeBalances([account], transactions, request.date).get(account.id) ?? 0;
  const difference = request.realBalanceCents - computed;

  return (
    <section className="mb-3 rounded-2xl border border-accent bg-surface p-3 text-sm">
      {difference === 0 ? (
        <p className="font-semibold">{account.name}: ora il saldo coincide con la banca</p>
      ) : (
        <>
          <p className="font-semibold">Differenza con la banca su {account.name}: {money.formatSigned(difference)}</p>
          <p className="pt-0.5 text-muted">Se trovi il movimento mancante aggiungilo con +: la differenza si aggiorna da sola.</p>
        </>
      )}
      <div className="mt-2 flex gap-2">
        <Button className="flex-1" onClick={resumeReconcile}>
          {difference === 0 ? 'Segna come verificato' : 'Torna alla verifica'}
        </Button>
        <Button variant="secondary" onClick={closeReconcile}>
          Chiudi
        </Button>
      </div>
    </section>
  );
}

export function Movimenti() {
  const { accounts, categories, holdings, reconciliations, transactions } = useData();
  const lookups = useRowLookups();
  const { lastUndo } = useFeedback();
  const today = todayIso();

  // Se si arriva qui per cercare il movimento mancante, si parte da quel conto e dall'ultima verifica.
  const [searching] = useState(() => {
    const request = reconcileStore.get();
    const account = accounts.find((item) => item.id === request?.accountId);
    return account ? { accountId: account.id, from: lastVerifiedDate(account, reconciliations) } : null;
  });

  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState(searching?.accountId ?? '');
  const [period, setPeriod] = useState<PeriodPreset>(searching ? 'personalizzato' : 'tutto');
  const [customFrom, setCustomFrom] = useState(searching?.from ?? '');
  const [customTo, setCustomTo] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinel = useRef<HTMLDivElement>(null);

  const filtersActive = query !== '' || categoryId !== '' || accountId !== '' || period !== 'tutto';

  const filtered = useMemo(() => {
    const range =
      period === 'personalizzato'
        ? { from: customFrom || undefined, to: customTo || undefined }
        : periodRange(period, today);
    const context = {
      accountNames: new Map(accounts.map((account) => [account.id, account.name])),
      categoryNames: new Map(categories.map((category) => [category.id, category.name])),
      holdingNames: new Map(holdings.map((holding) => [holding.id, holding.instrument])),
    };
    return filterTransactions(
      transactions,
      { query, categoryId: categoryId || undefined, accountId: accountId || undefined, ...range },
      context,
    ).sort(compareNewestFirst);
  }, [accounts, categories, holdings, transactions, query, categoryId, accountId, period, customFrom, customTo, today]);

  useEffect(() => setLimit(PAGE_SIZE), [query, categoryId, accountId, period, customFrom, customTo]);

  const hasMore = filtered.length > limit;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setLimit((current) => current + PAGE_SIZE);
      },
      { rootMargin: '400px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, limit]);

  const groups = useMemo(() => groupByDay(filtered.slice(0, limit)), [filtered, limit]);

  function actionsFor(transaction: Transaction): SwipeAction[] {
    const remove: SwipeAction = {
      label: 'Elimina',
      tone: 'danger',
      onPress: () => {
        deleteTransaction(transaction.id).then((undo) => notify('Movimento eliminato', undo), notifyError);
      },
    };
    if (!isEditable(transaction)) return [remove];
    const edit: SwipeAction = { label: 'Modifica', tone: 'neutral', onPress: () => openMovement(transaction) };
    // Un acquisto di quote ha il prezzo di quel giorno: copiarlo a oggi sarebbe sbagliato.
    if (!isEntryType(transaction.type)) return [edit, remove];
    return [
      {
        label: 'Duplica',
        tone: 'accent',
        onPress: () => {
          duplicateTransaction(transaction.id, today).then((undo) => notify('Movimento duplicato con la data di oggi', undo), notifyError);
        },
      },
      edit,
      remove,
    ];
  }

  function clearFilters() {
    setQuery('');
    setCategoryId('');
    setAccountId('');
    setPeriod('tutto');
    setCustomFrom('');
    setCustomTo('');
  }

  const categoryLabel = categories.find((category) => category.id === categoryId)?.name ?? 'Categoria';
  const accountLabel = accounts.find((account) => account.id === accountId)?.name ?? 'Conto';
  const periodLabel = PERIOD_PRESETS.find((preset) => preset.id === period)?.label ?? 'Periodo';

  return (
    <Screen
      title="Movimenti"
      showsAmounts
      action={
        lastUndo && (
          <button type="button" onClick={() => void undoLastAction()} className="-my-1.5 min-h-11 px-1 text-right text-sm leading-tight font-semibold text-accent">
            Annulla ultima azione
          </button>
        )
      }
    >
      <ReconcileBanner />
      <div className="space-y-2 pb-2">
        <TextInput
          type="search"
          placeholder="Cerca per nota, categoria, conto, importo"
          aria-label="Cerca movimenti"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <SelectChip
            label={categoryLabel}
            ariaLabel="Filtra per categoria"
            value={categoryId}
            onChange={setCategoryId}
            active={categoryId !== ''}
            options={[
              { value: '', label: 'Tutte le categorie' },
              ...categories.map((category) => ({ value: category.id, label: `${category.emoji} ${category.name}` })),
            ]}
          />
          <SelectChip
            label={accountLabel}
            ariaLabel="Filtra per conto"
            value={accountId}
            onChange={setAccountId}
            active={accountId !== ''}
            options={[
              { value: '', label: 'Tutti i conti' },
              ...accounts.map((account) => ({ value: account.id, label: account.name })),
            ]}
          />
          <SelectChip
            label={period === 'tutto' ? 'Periodo' : periodLabel}
            ariaLabel="Filtra per periodo"
            value={period}
            onChange={(value) => setPeriod(value as PeriodPreset)}
            active={period !== 'tutto'}
            options={PERIOD_PRESETS.map((preset) => ({ value: preset.id, label: preset.label }))}
          />
        </div>
        {period === 'personalizzato' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Dal">
              <TextInput type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} />
            </Field>
            <Field label="Al">
              <TextInput type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} />
            </Field>
          </div>
        )}
        {filtersActive && (
          <p className="flex items-center justify-between px-1 text-sm text-muted">
            <span>
              {filtered.length} {filtered.length === 1 ? 'movimento' : 'movimenti'}
            </span>
            <button type="button" onClick={clearFilters} className="min-h-10 font-medium text-accent">
              Azzera filtri
            </button>
          </p>
        )}
      </div>

      {filtered.length === 0 && (
        <p className="pt-8 text-center text-muted">
          {transactions.length === 0 ? 'Nessun movimento. Tocca + per iniziare.' : 'Nessun movimento con questi filtri.'}
        </p>
      )}

      {groups.map((group) => (
        <section key={group.date}>
          <h2 className="sticky top-0 z-10 bg-bg px-1 py-2 text-sm font-semibold text-muted">
            {formatDayHeading(group.date, today)}
          </h2>
          <ListGroup>
            {group.transactions.map((transaction) => (
              <SwipeRow
                key={transaction.id}
                actions={actionsFor(transaction)}
                onTap={isEditable(transaction) ? () => openMovement(transaction) : undefined}
              >
                <TransactionRow transaction={transaction} lookups={lookups} />
              </SwipeRow>
            ))}
          </ListGroup>
        </section>
      ))}
      {hasMore && <div ref={sentinel} className="h-1" />}
    </Screen>
  );
}

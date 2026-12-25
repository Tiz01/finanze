import { useMemo, useState } from 'react';
import { useData } from '../db/DataProvider';
import { setAccountBalance } from '../db/accounts';
import { createHolding, deleteHolding, deleteSnapshot, recordPrices, updateHolding, type PriceUpdate } from '../db/investments';
import { computeBalances } from '../domain/balances';
import { daysBetween, formatFullDate, formatShortDate } from '../domain/dates';
import {
  accountOverviews,
  activeHoldings,
  formatMicros,
  formatQuotes,
  hasPosition,
  investmentSeries,
  overviewTotals,
  parseMicros,
  portfolioTotals,
  positionValueCents,
  priceAgeLabel,
  snapshotAt,
  snapshotsByHolding,
  summarizeHoldings,
  type AccountOverview,
  type HoldingSummary,
} from '../domain/investments';
import {
  applyKeypadKey,
  formatCents,
  formatKeypadInput,
  formatRate,
  formatSignedCents,
  formatSignedRate,
  keypadInputToCents,
} from '../domain/money';
import { interestOverviews } from '../domain/interest';
import { isIsin, isSearchable, normalizeCode } from '../domain/quotes';
import { isTrade } from '../domain/trades';
import type { HoldingSnapshot, IsoDate } from '../domain/types';
import { usePriceSyncState, useInstrumentLookup, type InstrumentLookup, type PriceSyncState } from '../quotes';
import { routeHref } from '../router';
import { Button, ButtonLink, DateChip, Field, ListGroup, SectionTitle, SelectChip, SelectInput, TextInput, ToggleRow } from '../ui/controls';
import { DonutChart } from '../ui/DonutChart';
import { notify, notifyError } from '../ui/feedback';
import { HeroAmount } from '../ui/HeroAmount';
import { InterestAccountSection, NewInterestAccountForm } from '../ui/InterestAccount';
import { Keypad } from '../ui/Keypad';
import { useMoney } from '../ui/money';
import { NumberInput } from '../ui/NumberInput';
import { openMovement } from '../ui/openMovement';
import { Screen } from '../ui/Screen';
import { Sheet } from '../ui/Sheet';
import { StatGrid, StatTile } from '../ui/stats';
import { openNewTrade } from '../ui/tradeStore';
import { describeMovement, useRowLookups } from '../ui/TransactionRow';
import { useToday } from '../ui/useToday';
import { ValueChart } from '../ui/ValueChart';

const ALL_INSTRUMENTS = '';
// Oltre questi giorni non è un fine settimana o una festa: il prezzo si è proprio fermato.
const STALE_PRICE_DAYS = 7;
// Un grafico più corto di così si può ancora riempire indicando la data di acquisto.
const SHORT_HISTORY_DAYS = 7;
const MAX_HISTORY_ROWS = 60;

function gainTone(gainCents: number): string {
  if (gainCents === 0) return 'text-muted';
  return gainCents < 0 ? 'text-danger' : 'text-positive';
}

function LookupStatus({
  lookup,
  code,
  hasText,
  keptPrice,
  today,
}: {
  lookup: InstrumentLookup;
  code: string;
  hasText: boolean;
  /** L'ultimo prezzo di uno strumento già collegato, se adesso non si riesce a leggerlo. */
  keptPrice: number | null;
  today: IsoDate;
}) {
  if (lookup.status === 'found') {
    const { match, quote } = lookup;
    return (
      <div className="rounded-xl bg-bg px-3 py-2 text-sm" aria-live="polite">
        <p className="font-medium">{match.name}</p>
        <p className="text-muted tabular-nums">
          {formatMicros(quote.priceMicros, 2)} € · {quote.market} · {formatShortDate(quote.date, today).toLowerCase()}. Si aggiorna da solo.
        </p>
      </div>
    );
  }

  let text = 'Scrivi il codice o l’ISIN dello strumento: il prezzo arriva da solo.';
  if (lookup.status === 'searching') text = 'Cerco il prezzo…';
  if (lookup.status === 'idle' && hasText) text = 'Per il prezzo automatico serve il codice o l’ISIN. Altrimenti scrivi il prezzo qui sotto.';
  if (lookup.status === 'notFound') {
    text = isIsin(code)
      ? 'Nessun prezzo in euro per questo ISIN: scrivilo qui sotto.'
      : `Nessun prezzo per «${code}». Prova con l’ISIN, che trovi nell’app del broker, oppure scrivilo qui sotto.`;
  }
  if (lookup.status === 'failed') {
    text =
      keptPrice === null
        ? 'Non riesco a cercare il prezzo adesso: controlla la rete, oppure scrivilo qui sotto.'
        : `Non riesco a leggere il prezzo adesso: resta l’ultimo, ${formatMicros(keptPrice, 2)} €.`;
  }
  return (
    <p className="text-sm text-muted" aria-live="polite">
      {text}
    </p>
  );
}

/** Il punto di partenza di uno strumento nato con un acquisto: zero quote, e l'acquisto è già nell'elenco. */
function isStartingPoint(row: HoldingSnapshot): boolean {
  return row.quantityMicros === 0 && row.positionSetAt === undefined;
}

function HoldingForm({
  holdingId,
  summary,
  today,
  onClose,
}: {
  holdingId: string | null;
  summary: HoldingSummary | undefined;
  today: IsoDate;
  onClose: () => void;
}) {
  const { accounts, holdings, holdingSnapshots, transactions } = useData();
  const lookups = useRowLookups();
  const holding = holdings.find(({ id }) => id === holdingId);

  const options = accounts
    .filter(({ archived, id, type }) => type === 'investimento' && (!archived || id === holding?.accountId))
    .map(({ id, name }) => ({ value: id, label: name }));

  const [instrument, setInstrument] = useState(holding?.instrument ?? '');
  const [isin, setIsin] = useState(holding?.isin ?? '');
  const [accountId, setAccountId] = useState(holding?.accountId ?? options[0]?.value ?? '');
  const [quantityText, setQuantityText] = useState(summary ? formatMicros(summary.quantityMicros) : '');
  const [avgText, setAvgText] = useState(summary ? formatMicros(summary.avgPriceMicros, 2) : '');
  const [priceText, setPriceText] = useState(summary ? formatMicros(summary.priceMicros, 2) : '');
  const [date, setDate] = useState(today);
  const [paidFromAccount, setPaidFromAccount] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState('');

  const code = normalizeCode(isin) || normalizeCode(instrument);
  const lookup = useInstrumentLookup(code);

  // Uno strumento già collegato resta automatico anche se in questo momento manca la rete.
  const keepLink =
    holding?.quoteSource !== undefined &&
    summary !== undefined &&
    code === normalizeCode(holding.isin || holding.instrument) &&
    (lookup.status === 'failed' || lookup.status === 'searching');
  const automatic =
    lookup.status === 'found'
      ? { source: lookup.match.source, isin: lookup.match.isin, name: lookup.match.name, priceMicros: lookup.quote.priceMicros }
      : keepLink
        ? { source: holding.quoteSource as string, isin: holding.isin, name: holding.instrument, priceMicros: summary.priceMicros }
        : null;
  const waiting = lookup.status === 'searching' && !automatic && !holding;
  const hasText = code !== '';
  const showManual = !automatic && !waiting && hasText;

  const quantity = parseMicros(quantityText);
  const avg = parseMicros(avgText);
  const price = automatic ? automatic.priceMicros : parseMicros(priceText);

  const rows = useMemo(
    () => (holding ? (snapshotsByHolding(holdingSnapshots).get(holding.id) ?? []) : []),
    [holding, holdingSnapshots],
  );
  const positionCount = rows.filter(hasPosition).length;
  const trades = holding ? transactions.filter((transaction) => isTrade(transaction) && transaction.trade.holdingId === holding.id) : [];
  // Nei prezzi automatici ogni giorno ha la sua riga: qui contano solo quote e prezzo di acquisto.
  const history = [
    ...trades.map((trade) => ({ key: trade.id, date: trade.date, trade, row: null })),
    ...rows.filter((row) => (!automatic || hasPosition(row)) && !isStartingPoint(row)).map((row) => ({ key: row.id, date: row.date, trade: null, row })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  async function save() {
    if (!hasText) return setError('Scrivi il codice o il nome dello strumento');
    if (waiting) return setError('Aspetta un attimo: sto cercando il prezzo');
    if (quantity === null) return setError('Scrivi le quote come numero, per esempio 12,5');
    if (avg === null) return setError('Scrivi il prezzo di acquisto come numero, per esempio 150,25');
    if (price === null) return setError('Scrivi il prezzo attuale come numero, per esempio 168,39');

    const draft = {
      accountId,
      // I codici in maiuscolo, come li mostra il broker.
      instrument: isSearchable(normalizeCode(instrument)) ? normalizeCode(instrument) : instrument.trim() || automatic?.name || isin,
      isin: isin.trim() || automatic?.isin || '',
      ...(automatic ? { quoteSource: automatic.source } : {}),
    };
    // In una data passata vale il prezzo di allora, se è già noto: poi arrivano le chiusure vere.
    const priceThen = snapshotAt(rows, date)?.priceMicros ?? (avg > 0 ? avg : price);
    const priceMicros = automatic && date !== today ? priceThen : price;
    const position = { date, quantityMicros: quantity, avgPriceMicros: avg, priceMicros };
    try {
      if (holding) {
        // Con gli stessi numeri e la data proposta sono cambiati solo nome, ISIN o conto.
        const samePosition = summary?.quantityMicros === quantity && summary.avgPriceMicros === avg;
        const unchanged = date === today && samePosition && (automatic !== null || summary?.priceMicros === price);
        await updateHolding(holding.id, draft, unchanged ? null : position, today);
      } else {
        await createHolding(draft, position, today, { paidFromAccount });
      }
      notify(holding ? 'Strumento aggiornato' : 'Strumento aggiunto');
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Non è stato possibile salvare');
    }
  }

  async function remove() {
    if (!holding) return;
    try {
      notify('Strumento eliminato', await deleteHolding(holding.id));
      onClose();
    } catch (problem) {
      notifyError(problem);
    }
  }

  async function removeUpdate(id: string) {
    try {
      notify('Aggiornamento eliminato', await deleteSnapshot(id));
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Non è stato possibile eliminare');
    }
  }

  return (
    <Sheet title={holding ? holding.instrument : 'Nuovo strumento'} onClose={onClose} tall>
      <div className="space-y-3">
        {holding && (
          <div className="grid grid-cols-2 gap-2 pb-1">
            <Button
              onClick={() => {
                onClose();
                openNewTrade(holding.id, 'acquisto');
              }}
            >
              Ho comprato
            </Button>
            <Button
              variant="secondary"
              disabled={!summary || summary.quantityMicros === 0}
              onClick={() => {
                onClose();
                openNewTrade(holding.id, 'vendita');
              }}
            >
              Ho venduto
            </Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Nome o codice">
            <TextInput value={instrument} onChange={(event) => setInstrument(event.target.value)} placeholder="Es. codice ETF" autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label="ISIN">
            <TextInput value={isin} onChange={(event) => setIsin(event.target.value)} autoComplete="off" autoCapitalize="characters" />
          </Field>
        </div>
        <LookupStatus lookup={lookup} code={code} hasText={hasText} keptPrice={keepLink ? summary.priceMicros : null} today={today} />
        <Field label="Conto">
          <SelectInput value={accountId} onChange={setAccountId} options={options} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Quote">
            <NumberInput value={quantityText} onChange={setQuantityText} />
          </Field>
          <Field label="Prezzo di acquisto (€)">
            <NumberInput value={avgText} onChange={setAvgText} />
          </Field>
          {showManual && (
            <Field label="Prezzo attuale (€)">
              <NumberInput value={priceText} onChange={setPriceText} />
            </Field>
          )}
          <Field label={showManual ? 'Data' : 'Data di acquisto'}>
            <TextInput
              type="date"
              value={date}
              max={today}
              onChange={(event) => {
                if (event.target.value) setDate(event.target.value);
              }}
            />
          </Field>
        </div>
        <p className="text-sm text-muted">
          {holding
            ? 'Qui correggi i totali, se non tornano con il broker. Per un acquisto o una vendita usa i pulsanti in alto: quote, prezzo medio e liquidità si aggiornano da soli.'
            : `${showManual ? '' : 'Da quella data il grafico conta queste quote con i prezzi di allora. '}Se le hai comprate a più riprese, scrivi le quote totali e il prezzo medio di carico.`}{' '}
          Per un’obbligazione, le quote sono il nominale diviso 100.
        </p>
        {!holding && (
          <ToggleRow
            label="Togli la spesa dalla liquidità"
            hint="Attivalo se le hai comprate adesso, con i soldi che erano su questo conto."
            checked={paidFromAccount}
            onChange={setPaidFromAccount}
          />
        )}
        {quantity !== null && avg !== null && price !== null && (
          <p className="rounded-xl bg-bg px-3 py-2 text-sm">
            Valore <span className="font-semibold tabular-nums">{formatCents(positionValueCents(quantity, price))}</span>
            {' · '}
            <span className={`font-medium tabular-nums ${gainTone(positionValueCents(quantity, price) - positionValueCents(quantity, avg))}`}>
              {formatSignedCents(positionValueCents(quantity, price) - positionValueCents(quantity, avg))}
            </span>
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button className="w-full" onClick={() => void save()}>
          {holding ? 'Salva' : 'Aggiungi strumento'}
        </Button>

        {history.length > 0 && (
          <div>
            <span className="mb-1 block text-sm font-medium text-muted">Storia</span>
            <div className="divide-y divide-line overflow-hidden rounded-2xl bg-bg text-sm">
              {history.slice(0, MAX_HISTORY_ROWS).map(({ key, row, trade }) =>
                trade ? (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      onClose();
                      openMovement(trade);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left active:bg-line"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block">
                        {formatFullDate(trade.date)} · {trade.type === 'acquisto' ? 'Acquisto' : 'Vendita'}
                      </span>
                      <span className="block truncate text-xs text-muted tabular-nums">{describeMovement(trade, lookups, formatQuotes).details}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatCents(trade.amountCents)}</span>
                  </button>
                ) : (
                  <div key={key} className="flex min-h-12 items-center gap-3 px-3 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block">{formatFullDate(row.date)}</span>
                      <span className="block truncate text-xs text-muted tabular-nums">
                        {hasPosition(row)
                          ? `${formatQuotes(row.quantityMicros)} · acquisto ${formatMicros(row.avgPriceMicros, 2)} €${automatic ? '' : ` · ora ${formatMicros(row.priceMicros, 2)} €`}`
                          : `Prezzo ${formatMicros(row.priceMicros, 2)} €`}
                      </span>
                    </span>
                    {(!hasPosition(row) || positionCount > 1) && (
                      <button type="button" onClick={() => void removeUpdate(row.id)} className="min-h-10 shrink-0 px-1 font-medium text-danger">
                        Elimina
                      </button>
                    )}
                  </div>
                ),
              )}
              {history.length > MAX_HISTORY_ROWS && (
                <p className="px-3 py-2 text-xs text-muted">E altri {history.length - MAX_HISTORY_ROWS} più vecchi.</p>
              )}
            </div>
          </div>
        )}

        {holding &&
          (confirmingDelete ? (
            <>
              {trades.length > 0 && (
                <p className="text-sm text-muted">
                  Si eliminano anche {trades.length === 1 ? 'il suo acquisto o vendita' : `i suoi ${trades.length} acquisti e vendite`}, e la liquidità del conto torna a non contarli.
                </p>
              )}
              <Button variant="danger" className="w-full" onClick={() => void remove()}>
                Conferma eliminazione
              </Button>
            </>
          ) : (
            <Button variant="dangerOutline" className="w-full" onClick={() => setConfirmingDelete(true)}>
              Elimina strumento
            </Button>
          ))}
      </div>
    </Sheet>
  );
}

function PricesForm({ summaries, today, onClose }: { summaries: HoldingSummary[]; today: IsoDate; onClose: () => void }) {
  const [date, setDate] = useState(today);
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(summaries.map(({ holding, priceMicros }) => [holding.id, formatMicros(priceMicros, 2)])),
  );
  const [error, setError] = useState('');

  async function save() {
    const updates: PriceUpdate[] = [];
    for (const { holding, priceDate, priceMicros } of summaries) {
      const parsed = parseMicros(texts[holding.id] ?? '');
      if (parsed === null || parsed === 0) {
        setError(`Prezzo non valido per ${holding.instrument}`);
        return;
      }
      // Stesso prezzo con una data più recente: conferma che è ancora quello. Con una data passata è solo il valore proposto.
      if (parsed !== priceMicros || date > priceDate) updates.push({ holdingId: holding.id, priceMicros: parsed });
    }
    try {
      if (updates.length > 0) notify('Prezzi aggiornati', await recordPrices(date, updates, today));
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Non è stato possibile salvare');
    }
  }

  return (
    <Sheet title="Aggiorna i prezzi" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-muted">Leggili nell’app del broker. Quote e prezzo di acquisto restano quelli che hai già.</p>
        <DateChip label={formatShortDate(date, today)} ariaLabel="Data dei prezzi" value={date} onChange={setDate} />
        {summaries.map(({ holding, priceDate, priceMicros }) => (
          <Field
            key={holding.id}
            label={`${holding.instrument} (€)`}
            hint={`Ultimo: ${formatMicros(priceMicros, 2)} €, ${formatShortDate(priceDate, today).toLowerCase()}`}
          >
            <NumberInput value={texts[holding.id] ?? ''} onChange={(value) => setTexts((current) => ({ ...current, [holding.id]: value }))} />
          </Field>
        ))}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button className="w-full" onClick={() => void save()}>
          Salva i prezzi
        </Button>
      </div>
    </Sheet>
  );
}

function CashForm({ overview, today, onClose }: { overview: AccountOverview; today: IsoDate; onClose: () => void }) {
  const { account, cashCents } = overview;
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  async function save() {
    try {
      notify('Liquidità aggiornata', await setAccountBalance(account.id, keypadInputToCents(input), today));
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Non è stato possibile salvare');
    }
  }

  return (
    <Sheet title={`Liquidità di ${account.name}`} onClose={onClose}>
      <p className="text-center text-sm text-muted">
        Scrivi i soldi non investiti che vedi nel broker. Ora sono {formatCents(cashCents)}: con versamenti, acquisti e vendite si aggiornano da soli.
      </p>
      <p className={`py-3 text-center text-4xl font-semibold ${input === '' ? 'opacity-40' : ''}`}>{formatKeypadInput(input)}&nbsp;€</p>
      <div className="space-y-3">
        <Keypad
          onKey={(key) => {
            setError('');
            setInput((current) => applyKeypadKey(current, key));
          }}
        />
        {error && (
          <p role="alert" className="text-center text-sm text-danger">
            {error}
          </p>
        )}
        <Button className="w-full" disabled={input === ''} onClick={() => void save()}>
          Salva
        </Button>
        <p className="text-center text-xs text-muted">
          È il saldo del conto, lo stesso che vedi in Conti.{' '}
          {account.contaComeLiquidita ? 'Conta anche nella liquidità disponibile della Home.' : 'Resta fuori dalla liquidità disponibile della Home.'}
        </p>
      </div>
    </Sheet>
  );
}

function OverviewValue({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-muted">
        <span className={`size-2.5 shrink-0 rounded-[2px] ${swatch}`} aria-hidden="true" />
        {label}
      </dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function CashRow({ overview, today, onPress }: { overview: AccountOverview; today: IsoDate; onPress: () => void }) {
  const money = useMoney();
  const { account, cashCents } = overview;
  const updated = `Aggiornata ${formatShortDate(account.initialBalanceDate, today).toLowerCase()}`;
  return (
    <button type="button" onClick={onPress} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-bg">
      <span className="min-w-0 flex-1">
        <span className="block truncate">Liquidità</span>
        <span className="block truncate text-xs text-muted">{cashCents === account.initialBalanceCents ? updated : `${updated}, più i movimenti`}</span>
      </span>
      <span className="shrink-0 tabular-nums">{money.format(cashCents)}</span>
    </button>
  );
}

function PriceNote({ summaries, syncState, today }: { summaries: HoldingSummary[]; syncState: PriceSyncState; today: IsoDate }) {
  const automatic = summaries.filter(({ holding }) => holding.quoteSource);
  const manualCount = summaries.length - automatic.length;
  const oldest = portfolioTotals(automatic.length > 0 ? automatic : summaries).oldestPriceDate ?? today;
  const age = priceAgeLabel(oldest, today);

  let text = `Calcolati con i ${age}: si aggiornano quando li inserisci tu.`;
  if (automatic.length > 0) {
    const others = manualCount === 0 ? '' : manualCount === 1 ? ' Uno strumento lo aggiorni tu.' : ` ${manualCount} strumenti li aggiorni tu.`;
    if (syncState === 'failed') text = `Non riesco a leggere i prezzi automatici: restano i ${age}.${others}`;
    else if (daysBetween(oldest, today) > STALE_PRICE_DAYS) text = `Dai prezzi automatici non arriva niente di più recente: restano i ${age}.${others}`;
    else text = `Prezzi automatici da onvista, con qualche minuto di ritardo.${others}`;
  }
  return <p className="border-t border-line px-4 py-2 text-xs text-muted">{text}</p>;
}

function HoldingRow({ summary, onPress }: { summary: HoldingSummary; onPress: () => void }) {
  const money = useMoney();
  const { gainCents, gainRate, holding, priceMicros, quantityMicros, valueCents } = summary;
  const sold = quantityMicros === 0;
  return (
    <button type="button" onClick={onPress} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-bg">
      <span className="min-w-0 flex-1">
        <span className="block truncate">{holding.instrument}</span>
        <span className="block truncate text-xs text-muted tabular-nums">
          {sold ? 'Venduto tutto' : money.formatQuotes(quantityMicros)} · {formatMicros(priceMicros, 2)} €{holding.quoteSource ? '' : ' · a mano'}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block tabular-nums">{money.format(valueCents)}</span>
        {!sold && <span className={`block text-xs font-medium tabular-nums ${gainTone(gainCents)}`}>{money.formatSigned(gainCents)}{gainRate !== null && ` (${formatSignedRate(gainRate)})`}</span>}
      </span>
    </button>
  );
}

export function Investimenti() {
  const money = useMoney();
  const { accounts, holdings, positions, realizedGains, transactions } = useData();
  const today = useToday();
  const syncState = usePriceSyncState();

  // `new` apre il modulo vuoto; altrimenti è lo strumento da modificare.
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [updatingPrices, setUpdatingPrices] = useState(false);
  const [editingCash, setEditingCash] = useState<string | null>(null);
  const [addingSavings, setAddingSavings] = useState(false);
  const [chartInstrument, setChartInstrument] = useState(ALL_INSTRUMENTS);

  const active = useMemo(() => activeHoldings(holdings, accounts), [holdings, accounts]);
  const summaries = useMemo(() => summarizeHoldings(active, positions, today), [active, positions, today]);
  const totals = portfolioTotals(summaries);
  const balances = useMemo(() => computeBalances(accounts, transactions, today), [accounts, transactions, today]);
  const overviews = useMemo(() => accountOverviews(accounts, summaries, balances), [accounts, summaries, balances]);
  const savings = useMemo(() => interestOverviews(accounts, transactions, balances, today), [accounts, transactions, balances, today]);
  const overall = overviewTotals(overviews, savings);

  const charted = active.find(({ id }) => id === chartInstrument);
  const series = useMemo(
    () => investmentSeries(charted ? [charted] : active, positions, today),
    [active, charted, positions, today],
  );

  if (overviews.length === 0 && savings.length === 0) {
    return (
      <Screen title="Investimenti">
        <section className="space-y-3 rounded-2xl bg-surface p-4">
          <h2 className="font-semibold">Per iniziare, aggiungi dove tieni i soldi</h2>
          <p className="text-sm text-muted">Per il broker, in Conti scegli il tipo Investimento. Per un conto che dà interessi, usa Conto remunerato. Nessuno dei due entra nella liquidità disponibile.</p>
          <ButtonLink href={routeHref('impostazioni/conti')}>Crea il conto del broker</ButtonLink>
          <Button variant="secondary" className="w-full" onClick={() => setAddingSavings(true)}>
            Aggiungi conto remunerato
          </Button>
        </section>
        {addingSavings && <NewInterestAccountForm today={today} onClose={() => setAddingSavings(false)} />}
      </Screen>
    );
  }

  // A mano si aggiornano quelli senza prezzo automatico, e tutti se la lettura automatica non funziona.
  const manual = syncState === 'failed' ? summaries : summaries.filter(({ holding }) => !holding.quoteSource);
  const hasAutomatic = summaries.some(({ holding }) => holding.quoteSource);
  const firstChartDate = series[0]?.date ?? today;

  const showOverview = summaries.length > 0 || savings.length > 0 || overall.cashCents !== 0;
  // Investito meno versato fa il guadagno: per questo i conti remunerati entrano in tutte e tre le cifre.
  const paidInCents = totals.costCents + savings.reduce((sum, { capitalCents }) => sum + capitalCents, 0);
  const gainCents = totals.gainCents + savings.reduce((sum, { receivedCents }) => sum + receivedCents, 0);
  const cashOverview = overviews.find(({ account }) => account.id === editingCash);
  const soldGainCents = transactions.reduce((sum, { id, trade }) => (active.some((holding) => holding.id === trade?.holdingId) ? sum + (realizedGains.get(id) ?? 0) : sum), 0);
  // Il pulsante propone lo strumento comprato per ultimo: con un piano di accumulo è quasi sempre lo stesso.
  const latestTrade = transactions.filter(isTrade).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const usualHolding = active.find(({ id }) => id === latestTrade?.trade.holdingId) ?? active[0];

  const hero = showOverview ? <HeroAmount label="Totale dei conti investimento" cents={overall.totalCents} /> : undefined;

  return (
    <Screen title="Investimenti" hero={hero} showsAmounts={!showOverview}>
      {showOverview && (
        <>
          <div className="rounded-2xl bg-surface">
            <div className="flex items-center gap-4 p-4">
              <DonutChart
                segments={[
                  { label: savings.length > 0 ? 'Strumenti' : 'Investito', cents: overall.investedCents, color: 'var(--series-1)' },
                  { label: 'Conti remunerati', cents: overall.savingsCents, color: 'var(--series-4)' },
                  { label: 'Liquidità', cents: overall.cashCents, color: 'var(--series-3)' },
                ]}
              >
                {overall.investedShare !== null && (
                  <>
                    <span className="text-lg leading-tight font-bold">{formatRate(overall.investedShare)}</span>
                    <span className="text-[11px] leading-tight text-muted">investito</span>
                  </>
                )}
              </DonutChart>
              <dl className="min-w-0 flex-1 space-y-2">
                {(savings.length === 0 || summaries.length > 0) && (
                  <OverviewValue swatch="bg-series-1" label={savings.length > 0 ? 'Strumenti' : 'Investito'} value={money.format(overall.investedCents)} />
                )}
                {savings.length > 0 && <OverviewValue swatch="bg-series-4" label="Conti remunerati" value={money.format(overall.savingsCents)} />}
                {overviews.length > 0 && <OverviewValue swatch="bg-series-3" label="Liquidità" value={money.format(overall.cashCents)} />}
              </dl>
            </div>
            {(summaries.length > 0 || savings.length > 0) && (
              <div className="border-t border-line">
                <StatGrid>
                  <StatTile label={savings.length > 0 ? 'Soldi versati' : 'Costo di acquisto'} value={money.format(paidInCents)} />
                  <StatTile
                    label="Guadagno o perdita"
                    value={money.formatSigned(gainCents)}
                    hint={paidInCents > 0 ? formatSignedRate(gainCents / paidInCents) : undefined}
                    negative={gainCents < 0}
                  />
                </StatGrid>
              </div>
            )}
            {soldGainCents !== 0 && (
              <p className="border-t border-line px-4 py-2 text-xs text-muted">
                Con le vendite hai già {soldGainCents > 0 ? 'guadagnato' : 'perso'} {money.format(Math.abs(soldGainCents))}: sono nella liquidità, non nel guadagno qui sopra.
              </p>
            )}
            {summaries.length > 0 && <PriceNote summaries={summaries} syncState={syncState} today={today} />}
          </div>
          {usualHolding && (
            <Button className="mt-3 w-full" onClick={() => openNewTrade(usualHolding.id, 'acquisto')}>
              Ho comprato o venduto quote
            </Button>
          )}
          {manual.length > 0 && (
            <Button variant="secondary" className="mt-2 w-full" onClick={() => setUpdatingPrices(true)}>
              Aggiorna i prezzi
            </Button>
          )}
        </>
      )}

      {overviews.map((overview) => {
        const { account, cashCents, holdings: rows, investedCents, totalCents } = overview;
        return (
          <section key={account.id}>
            <div className="px-1 pt-4 pb-2">
              <div className="flex items-baseline justify-between gap-3 text-sm font-semibold text-muted">
                <h2 className="min-w-0 truncate">{account.name}</h2>
                <span className="shrink-0 tabular-nums">{money.format(totalCents)}</span>
              </div>
              <p className="text-xs text-muted tabular-nums">
                Investito {money.format(investedCents)} · Liquidità {money.format(cashCents)}
              </p>
            </div>
            <ListGroup>
              {rows.toSorted((a, b) => Number(a.quantityMicros === 0) - Number(b.quantityMicros === 0)).map((summary) => (
                <HoldingRow key={summary.holding.id} summary={summary} onPress={() => setEditing(summary.holding.id)} />
              ))}
              <CashRow overview={overview} today={today} onPress={() => setEditingCash(account.id)} />
            </ListGroup>
          </section>
        );
      })}

      {savings.map((overview) => (
        <InterestAccountSection key={overview.account.id} overview={overview} today={today} />
      ))}

      <div className="mt-4 space-y-2">
        {overviews.length > 0 && (
          <Button variant="secondary" className="w-full" onClick={() => setEditing('new')}>
            Aggiungi strumento
          </Button>
        )}
        <Button variant="secondary" className="w-full" onClick={() => setAddingSavings(true)}>
          Aggiungi conto remunerato
        </Button>
      </div>

      {summaries.length > 0 && (
        <>
          <SectionTitle>Andamento</SectionTitle>
          <div className="rounded-2xl bg-surface p-4">
            {active.length > 1 && (
              <div className="pb-3">
                <SelectChip
                  label={charted?.instrument ?? 'Tutti gli strumenti'}
                  ariaLabel="Scegli lo strumento"
                  value={charted?.id ?? ALL_INSTRUMENTS}
                  onChange={setChartInstrument}
                  active={charted !== undefined}
                  options={[
                    { value: ALL_INSTRUMENTS, label: 'Tutti gli strumenti' },
                    ...active.map(({ id, instrument }) => ({ value: id, label: instrument })),
                  ]}
                />
              </div>
            )}
            {series.length >= 2 && <ValueChart points={series} today={today} baselineLabel="Costo di acquisto" />}
            {series.length < 2 && !hasAutomatic && (
              <p className="text-sm text-muted">La linea compare da domani: ogni aggiornamento dei prezzi aggiunge un pezzo di storia.</p>
            )}
            {hasAutomatic && daysBetween(firstChartDate, today) < SHORT_HISTORY_DAYS && (
              <p className="text-sm text-muted">Per riempire il grafico, tocca uno strumento e indica la data di acquisto.</p>
            )}
          </div>
        </>
      )}

      {editing !== null && (
        <HoldingForm
          key={editing}
          holdingId={editing === 'new' ? null : editing}
          summary={summaries.find(({ holding }) => holding.id === editing)}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
      {updatingPrices && <PricesForm summaries={manual} today={today} onClose={() => setUpdatingPrices(false)} />}
      {addingSavings && <NewInterestAccountForm today={today} onClose={() => setAddingSavings(false)} />}
      {cashOverview && <CashForm key={cashOverview.account.id} overview={cashOverview} today={today} onClose={() => setEditingCash(null)} />}
    </Screen>
  );
}

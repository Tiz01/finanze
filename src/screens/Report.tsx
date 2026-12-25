import { useMemo, useState, type ReactNode } from 'react';
import { useData } from '../db/DataProvider';
import { computeBalances, liquidityCents, liquiditySeries } from '../domain/balances';
import { formatCents, formatOneDecimal, formatRate, formatSignedCents } from '../domain/money';
import {
  formatMonthShort,
  formatPeriod,
  periodRangeFor,
  PERIOD_KINDS,
  shiftPeriod,
  type DateRange,
  type PeriodKind,
} from '../domain/periods';
import {
  autonomyMonths,
  averageMonthlyExpense,
  baselineMonths,
  expensesByCategory,
  monthlyBreakdown,
  movementsBehind,
  summarizePeriod,
  type CategoryExpense,
  type IncomeSources,
  type ReportSlice,
} from '../domain/reports';
import type { Category } from '../domain/types';
import { ChevronRight, Field, SectionTitle, Segmented, TextInput } from '../ui/controls';
import { MovementsSheet } from '../ui/MovementsSheet';
import { PeriodStepper } from '../ui/PeriodStepper';
import { Screen } from '../ui/Screen';
import { StatGrid, StatTile } from '../ui/stats';
import { ValueChart } from '../ui/ValueChart';
import { useToday } from '../ui/useToday';

const KIND_LABELS: Record<PeriodKind, string> = {
  mese: 'Mese',
  trimestre: 'Trimestre',
  anno: 'Anno',
  personalizzato: 'Personalizzato',
};
const KIND_OPTIONS = PERIOD_KINDS.map((value) => ({ value, label: KIND_LABELS[value] }));

function percent(ratio: number): string {
  return `${Math.max(0, Math.min(1, ratio)) * 100}%`;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <div className="rounded-2xl bg-surface p-4">{children}</div>
    </>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

/** Barra orizzontale di una sola tinta: la lunghezza dice già quanto, e il valore è sempre scritto. */
function BarRow({
  label,
  value,
  ratio,
  tickRatio,
  note,
  onPress,
}: {
  label: ReactNode;
  value: string;
  ratio: number;
  tickRatio?: number;
  note?: ReactNode;
  onPress: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onPress} className="-mx-2 block w-[calc(100%+1rem)] rounded-xl px-2 py-1.5 text-left active:bg-bg">
        <span className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">{label}</span>
          <span className="flex shrink-0 items-center gap-1 font-medium tabular-nums">
            {value}
            <ChevronRight className="size-4" />
          </span>
        </span>
        {(ratio > 0 || tickRatio !== undefined) && (
          <span className="relative mt-1.5 block h-2" aria-hidden="true">
            {ratio > 0 && <span className="block h-full min-w-0.5 rounded-r-[4px] bg-series-1" style={{ width: percent(ratio) }} />}
            {tickRatio !== undefined && (
              <span className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-ink" style={{ left: percent(tickRatio) }} />
            )}
          </span>
        )}
        {note && <span className="mt-1 block text-xs text-muted">{note}</span>}
      </button>
    </li>
  );
}

/** Una cifra toccata: il titolo del pannello e quali movimenti mostrare. */
interface Opened {
  title: string;
  slice: ReportSlice;
}

const SOURCE_LABELS: readonly { source: keyof IncomeSources; label: string }[] = [
  { source: 'salaryCents', label: 'Stipendio' },
  { source: 'giftsCents', label: 'Regali e soldi ricevuti' },
  { source: 'refundsCents', label: 'Rimborsi' },
  { source: 'otherCents', label: 'Altro' },
];

function IncomeBySource({
  sources,
  totalCents,
  nettedCents,
  onOpen,
}: {
  sources: IncomeSources;
  totalCents: number;
  nettedCents: number;
  onOpen: (opened: Opened) => void;
}) {
  const rows = SOURCE_LABELS.map((item) => ({ ...item, cents: sources[item.source] }));
  const largest = Math.max(...rows.map((row) => row.cents));

  return (
    <>
      {totalCents === 0 ? (
        <EmptyNote>Nessuna entrata in questo periodo.</EmptyNote>
      ) : (
        <ul className="space-y-1">
          {rows.map((row) => (
            <BarRow
              key={row.label}
              onPress={() => onOpen({ title: row.label, slice: { kind: 'fonte', source: row.source } })}
              label={row.label}
              value={formatCents(row.cents)}
              ratio={row.cents / largest}
              note={row.cents > 0 ? `${formatRate(row.cents / totalCents)} delle entrate` : undefined}
            />
          ))}
        </ul>
      )}
      {nettedCents > 0 && (
        <p className="pt-3 text-xs text-muted">Altri {formatCents(nettedCents)} di rimborsi sono già sottratti dalle spese.</p>
      )}
    </>
  );
}

function deltaNote(row: CategoryExpense): ReactNode {
  const expected = row.expectedCents ?? 0;
  if (expected === 0) return row.cents > 0 ? 'Nessuna spesa nei mesi di confronto' : null;
  const change = (row.cents - expected) / expected;
  if (Math.round(change * 100) === 0) return 'In linea';
  const up = change > 0;
  return <span className={up ? 'text-danger' : 'text-positive'}>{`${up ? '+' : ''}${formatRate(change)}`}</span>;
}

function ExpensesByCategory({
  rows,
  categories,
  baselineCount,
  isMonth,
  onOpen,
}: {
  rows: CategoryExpense[];
  categories: Map<string, Category>;
  baselineCount: number;
  isMonth: boolean;
  onOpen: (opened: Opened) => void;
}) {
  if (rows.length === 0) return <EmptyNote>Nessuna spesa in questo periodo.</EmptyNote>;

  const largest = Math.max(...rows.map((row) => Math.max(row.cents, row.expectedCents ?? 0)));
  const baselineLabel = baselineCount === 1 ? 'Media dell’ultimo mese' : `Media ${baselineCount} mesi`;

  return (
    <>
      {baselineCount > 0 && (
        <p className="flex items-center gap-2 pb-3 text-xs text-muted">
          <span className="h-3 w-0.5 shrink-0 bg-ink" aria-hidden="true" />
          La tacca è la media dei {baselineCount === 1 ? 'mese' : `${baselineCount} mesi`} prima del periodo
        </p>
      )}
      <ul className="space-y-1">
        {rows.map((row) => {
          const category = categories.get(row.categoryId);
          const delta = deltaNote(row);
          return (
            <BarRow
              key={row.categoryId}
              onPress={() => onOpen({ title: `${category?.emoji ?? ''} ${category?.name ?? 'Spese'}`.trim(), slice: { kind: 'categoria', categoryId: row.categoryId } })}
              label={
                <>
                  <span aria-hidden="true">{category?.emoji} </span>
                  {category?.name}
                </>
              }
              value={formatCents(row.cents)}
              ratio={row.cents / largest}
              tickRatio={row.expectedCents === null ? undefined : row.expectedCents / largest}
              note={
                row.averageCents === null ? undefined : (
                  <>
                    {baselineLabel}: {formatCents(row.averageCents)}
                    {isMonth ? '' : ' al mese'}
                    {delta && <> · {delta}</>}
                  </>
                )
              }
            />
          );
        })}
      </ul>
    </>
  );
}

function FixedVersusVariable({ fixedCents, variableCents, onOpen }: { fixedCents: number; variableCents: number; onOpen: (opened: Opened) => void }) {
  const total = fixedCents + variableCents;
  if (total === 0) return <EmptyNote>Nessuna spesa in questo periodo.</EmptyNote>;

  const rows = [
    { label: 'Fisse', cents: fixedCents, fill: 'bg-series-1', title: 'Spese fisse', slice: { kind: 'fisse' } },
    { label: 'Variabili', cents: variableCents, fill: 'bg-series-2', title: 'Spese variabili', slice: { kind: 'variabili' } },
  ] as const;

  return (
    <>
      {/* Lo spazio tra i due tratti li separa senza bisogno di un bordo. */}
      <div className="flex h-3 gap-0.5" aria-hidden="true">
        {rows
          .filter((row) => row.cents > 0)
          .map((row) => (
            <div key={row.label} className={`first:rounded-l-[2px] last:rounded-r-[4px] ${row.fill}`} style={{ flexGrow: row.cents, flexBasis: 0 }} />
          ))}
      </div>
      <ul className="pt-1.5 text-sm">
        {rows.map((row) => (
          <li key={row.label}>
            <button type="button" onClick={() => onOpen({ title: row.title, slice: row.slice })} className="flex min-h-10 w-full items-center gap-2 text-left active:opacity-70">
              <span className={`size-2.5 shrink-0 rounded-[2px] ${row.fill}`} aria-hidden="true" />
              <span className="min-w-0 flex-1">{row.label}</span>
              <span className="font-medium tabular-nums">{formatCents(row.cents)}</span>
              <span className="w-11 text-right text-muted tabular-nums">{formatRate(row.cents / total)}</span>
              <ChevronRight className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      <p className="pt-2 text-xs text-muted">Fisse: le categorie segnate come fisse e i movimenti delle ricorrenze.</p>
    </>
  );
}

function MonthByMonth({ rows }: { rows: ReturnType<typeof monthlyBreakdown> }) {
  return (
    <table className="w-full text-sm tabular-nums">
      <thead>
        <tr className="text-right text-xs text-muted">
          <th className="pb-1.5 text-left font-medium">Mese</th>
          <th className="pb-1.5 font-medium">Entrate</th>
          <th className="pb-1.5 font-medium">Uscite</th>
          <th className="pb-1.5 font-medium">Risparmio</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line text-right">
        {rows.map((row) => (
          <tr key={row.month}>
            <td className="py-1.5 text-left text-muted">{formatMonthShort(row.month)}</td>
            <td className="py-1.5">{formatCents(row.incomeCents)}</td>
            <td className="py-1.5">{formatCents(row.expenseCents)}</td>
            <td className={`py-1.5 ${row.savingsCents < 0 ? 'text-danger' : ''}`}>{formatCents(row.savingsCents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Report() {
  const data = useData();
  const { accounts, categories, transactions } = data;
  const today = useToday();

  const [kind, setKind] = useState<PeriodKind>('mese');
  const [anchor, setAnchor] = useState(today);
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [customTo, setCustomTo] = useState(today);
  const [opened, setOpened] = useState<Opened | null>(null);

  const range: DateRange =
    kind === 'personalizzato'
      ? { from: customFrom <= customTo ? customFrom : customTo, to: customFrom <= customTo ? customTo : customFrom }
      : periodRangeFor(kind, anchor);
  // Ciò che ha una data futura non è ancora successo: come per i saldi, non conta.
  const from = range.from > today ? today : range.from;
  const to = range.to > today ? today : range.to;

  const summary = useMemo(() => summarizePeriod(data, from, to), [data, from, to]);
  const rows = useMemo(() => expensesByCategory(transactions, from, to), [transactions, from, to]);
  const baselineCount = useMemo(() => baselineMonths(transactions, from).length, [transactions, from]);
  const months = useMemo(() => monthlyBreakdown(data, from, to), [data, from, to]);
  const series = useMemo(() => liquiditySeries(accounts, transactions, from, to), [accounts, transactions, from, to]);

  const autonomy = useMemo(() => {
    const liquidity = liquidityCents(accounts, computeBalances(accounts, transactions, today));
    const baseline = averageMonthlyExpense(transactions, today);
    return {
      months: autonomyMonths(liquidity, baseline?.averageCents ?? null),
      hint: baseline
        ? `Oggi · ${baseline.months.length === 1 ? 'spese dell’ultimo mese' : `media ${baseline.months.length} mesi`}: ${formatCents(baseline.averageCents)}`
        : 'Serve almeno un mese completo di spese',
    };
  }, [accounts, transactions, today]);

  const categoriesById = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);

  function changeKind(next: PeriodKind) {
    if (next === 'personalizzato') {
      setCustomFrom(from);
      setCustomTo(to);
    }
    setKind(next);
  }

  const isCurrent = kind !== 'personalizzato' && range.to >= today;
  const investedLabel = kind === 'mese' ? (isCurrent ? 'Investito questo mese' : 'Investito nel mese') : 'Investito nel periodo';

  if (accounts.length === 0 && transactions.length === 0) {
    return (
      <Screen title="Report">
        <p className="pt-8 text-center text-muted">Il report si riempie quando crei un conto e registri i primi movimenti.</p>
      </Screen>
    );
  }

  return (
    <Screen title="Report">
      <div className="space-y-2">
        <Segmented options={KIND_OPTIONS} value={kind} onChange={changeKind} fitLabels />
        {kind === 'personalizzato' ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Dal">
              <TextInput
                type="date"
                value={customFrom}
                onChange={(event) => {
                  if (event.target.value) setCustomFrom(event.target.value);
                }}
              />
            </Field>
            <Field label="Al">
              <TextInput
                type="date"
                value={customTo}
                onChange={(event) => {
                  if (event.target.value) setCustomTo(event.target.value);
                }}
              />
            </Field>
          </div>
        ) : (
          <PeriodStepper
            label={formatPeriod(kind, range)}
            onPrevious={() => setAnchor(shiftPeriod(kind, anchor, -1))}
            onNext={() => setAnchor(shiftPeriod(kind, anchor, 1))}
            canGoNext={!isCurrent}
          />
        )}
      </div>

      <SectionTitle>Riepilogo</SectionTitle>
      <div className="overflow-hidden rounded-2xl bg-surface">
        <StatGrid>
          <StatTile label="Entrate" value={formatCents(summary.incomeCents)} onPress={() => setOpened({ title: 'Entrate', slice: { kind: 'entrate' } })} />
          <StatTile label="Uscite" value={formatCents(summary.expenseCents)} onPress={() => setOpened({ title: 'Uscite', slice: { kind: 'uscite' } })} />
          <StatTile label="Risparmio netto" value={formatCents(summary.savingsCents)} negative={summary.savingsCents < 0} />
          <StatTile label={investedLabel} value={formatCents(summary.investedCents)} />
          <StatTile
            label="Rettifiche"
            value={formatCents(summary.adjustmentCents)}
            hint="Soldi non tracciati"
            negative={summary.adjustmentCents < 0}
          />
          <StatTile
            label="Mesi di autonomia"
            value={autonomy.months === null ? '—' : formatOneDecimal(autonomy.months)}
            hint={autonomy.hint}
          />
        </StatGrid>
        {summary.marketCents !== 0 && (
          <p className="border-t border-line px-4 py-2 text-xs text-muted">
            I conti investimento sono variati di {formatSignedCents(summary.marketCents)} per il mercato: non conta nel risparmio.
          </p>
        )}
      </div>

      <SectionTitle>Tasso di risparmio</SectionTitle>
      <div className="rounded-2xl bg-surface">
        <StatGrid>
          <StatTile
            label="Sul solo stipendio"
            value={summary.salarySavingsRate === null ? '—' : formatRate(summary.salarySavingsRate)}
            hint={summary.salarySavingsRate === null ? 'Nessuno stipendio nel periodo' : undefined}
            negative={summary.salarySavingsRate !== null && summary.salarySavingsRate < 0}
          />
          <StatTile
            label="Su tutte le entrate"
            value={summary.savingsRate === null ? '—' : formatRate(summary.savingsRate)}
            hint={summary.savingsRate === null ? 'Nessuna entrata nel periodo' : undefined}
            negative={summary.savingsRate !== null && summary.savingsRate < 0}
          />
        </StatGrid>
      </div>

      <Card title="Entrate per fonte">
        <IncomeBySource sources={summary.sources} totalCents={summary.incomeCents} nettedCents={summary.nettedRefundsCents} onOpen={setOpened} />
      </Card>

      <Card title="Spese per categoria">
        <ExpensesByCategory rows={rows} categories={categoriesById} baselineCount={baselineCount} isMonth={kind === 'mese'} onOpen={setOpened} />
      </Card>

      <Card title="Spese fisse e variabili">
        <FixedVersusVariable fixedCents={summary.fixedCents} variableCents={summary.variableCents} onOpen={setOpened} />
      </Card>

      <Card title="Andamento della liquidità">
        {series.length >= 2 ? (
          <ValueChart points={series} today={today} />
        ) : series[0] ? (
          <EmptyNote>
            Per ora c’è un solo giorno: {formatCents(series[0].cents)}. La linea compare dal secondo giorno dopo aver inserito i saldi dei conti.
          </EmptyNote>
        ) : (
          <EmptyNote>Nessun saldo in questo periodo: la linea parte dalla data del saldo iniziale dei conti.</EmptyNote>
        )}
      </Card>

      {months.length > 1 && (
        <Card title="Mese per mese">
          <MonthByMonth rows={months} />
        </Card>
      )}

      {opened && (
        <MovementsSheet title={opened.title} period={formatPeriod(kind, range)} items={movementsBehind(data, opened.slice, from, to)} onClose={() => setOpened(null)} />
      )}
    </Screen>
  );
}

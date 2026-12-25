import { useMemo, useState } from 'react';
import { useData } from '../db/DataProvider';
import { ACCOUNT_TYPE_LABELS } from '../domain/accounts';
import { computeBalances } from '../domain/balances';
import { addMonths, formatFullDate } from '../domain/dates';
import { activeHoldings, summarizeHoldings } from '../domain/investments';
import { formatCents, formatRate, formatSignedCents } from '../domain/money';
import { dailyNetWorth, lateEntries, monthlyChange, netWorth, netWorthWindow, type WealthKind } from '../domain/netWorth';
import { routeHref } from '../router';
import { ListGroup, SectionTitle, Segmented } from '../ui/controls';
import { DonutChart } from '../ui/DonutChart';
import { Screen } from '../ui/Screen';
import { useToday } from '../ui/useToday';
import { ValueChart } from '../ui/ValueChart';

// Gli stessi colori della scheda Investimenti: una cosa ha sempre la sua tinta.
const PARTS: Record<WealthKind, { label: string; swatch: string; color: string }> = {
  liquidita: { label: 'Liquidità', swatch: 'bg-series-3', color: 'var(--series-3)' },
  investimenti: { label: 'Investimenti', swatch: 'bg-series-1', color: 'var(--series-1)' },
  remunerati: { label: 'Conti remunerati', swatch: 'bg-series-4', color: 'var(--series-4)' },
  altri: { label: 'Altri conti', swatch: 'bg-muted', color: 'var(--muted)' },
};

const SPANS = [
  { value: '3', label: '3 mesi' },
  { value: '12', label: '1 anno' },
  { value: 'tutto', label: 'Tutto' },
] as const;
type Span = (typeof SPANS)[number]['value'];

export function Patrimonio() {
  const { accounts, holdings, positions, transactions } = useData();
  const today = useToday();
  const [span, setSpan] = useState<Span>('tutto');

  const active = useMemo(() => activeHoldings(holdings, accounts), [accounts, holdings]);
  const { parts, totalCents } = useMemo(
    () => netWorth(accounts, computeBalances(accounts, transactions, today), summarizeHoldings(active, positions, today)),
    [accounts, active, positions, today, transactions],
  );
  const daily = useMemo(() => dailyNetWorth(accounts, transactions, active, positions, today), [accounts, active, positions, today, transactions]);
  const series = useMemo(() => netWorthWindow(daily, span === 'tutto' ? null : addMonths(today, -Number(span))), [daily, span, today]);
  const change = monthlyChange(daily, today);
  const start = series[0]?.date ?? today;
  const late = lateEntries(accounts, start);
  const liquid = parts.find(({ kind }) => kind === 'liquidita')?.cents ?? 0;
  const positive = parts.reduce((sum, { cents }) => sum + Math.max(cents, 0), 0);

  return (
    <Screen
      back={{ href: routeHref('home'), label: 'Home' }}
      hero={
        <>
          <h1 className="text-sm font-medium text-muted">Patrimonio totale</h1>
          <p className={`text-4xl font-bold ${totalCents < 0 ? 'text-danger' : ''}`}>{formatCents(totalCents)}</p>
        </>
      }
    >
      {parts.length === 0 ? (
        <p className="pt-8 text-center text-muted">Il patrimonio compare quando crei il primo conto.</p>
      ) : (
        <>
          <div className="flex items-center gap-4 rounded-2xl bg-surface p-4">
            <DonutChart segments={parts.map(({ cents, kind }) => ({ label: PARTS[kind].label, cents, color: PARTS[kind].color }))}>
              {positive > 0 && (
                <>
                  <span className="text-lg leading-tight font-bold">{formatRate(Math.max(liquid, 0) / positive)}</span>
                  <span className="text-[11px] leading-tight text-muted">liquidità</span>
                </>
              )}
            </DonutChart>
            <dl className="min-w-0 flex-1 space-y-2">
              {parts.map(({ cents, kind }) => (
                <div key={kind}>
                  <dt className="flex items-center gap-1.5 text-xs text-muted">
                    <span className={`size-2.5 shrink-0 rounded-[2px] ${PARTS[kind].swatch}`} aria-hidden="true" />
                    {PARTS[kind].label}
                  </dt>
                  <dd className={`font-semibold ${cents < 0 ? 'text-danger' : ''}`}>{formatCents(cents)}</dd>
                </div>
              ))}
            </dl>
          </div>

          <SectionTitle>Andamento</SectionTitle>
          <div className="rounded-2xl bg-surface p-4">
            {change !== null && (
              <p className="pb-3 text-sm">
                Nell’ultimo mese <span className={`font-semibold ${change < 0 ? 'text-danger' : change > 0 ? 'text-positive' : ''}`}>{formatSignedCents(change)}</span>
              </p>
            )}
            <div className="pb-3">
              <Segmented options={SPANS} value={span} onChange={setSpan} />
            </div>
            {series.length >= 2 ? (
              <ValueChart points={series} today={today} />
            ) : (
              <p className="text-sm text-muted">La linea compare dal secondo giorno dopo aver inserito i saldi dei conti.</p>
            )}
            {late.length > 0 && (
              <p className="pt-2 text-xs text-muted">
                Un conto entra nel totale dal giorno del suo primo saldo: {late.map(({ account, date }) => `${account.name} dal ${formatFullDate(date)}`).join(', ')}.
              </p>
            )}
          </div>

          {parts.map(({ kind, rows }) => (
            <section key={kind}>
              <SectionTitle>{PARTS[kind].label}</SectionTitle>
              <ListGroup>
                {rows.map(({ account, cents }) => (
                  <div key={account.id} className="flex min-h-13 items-center justify-between gap-3 px-4 py-2">
                    <span className="min-w-0">
                      <span className="block truncate">{account.name}</span>
                      <span className="block truncate text-xs text-muted">{ACCOUNT_TYPE_LABELS[account.type]}</span>
                    </span>
                    <span className={`shrink-0 tabular-nums ${cents < 0 ? 'text-danger' : ''}`}>{formatCents(cents)}</span>
                  </div>
                ))}
              </ListGroup>
            </section>
          ))}
          <p className="px-1 pt-3 text-xs text-muted">
            Sono compresi tutti i conti in uso, con gli strumenti all’ultimo prezzo noto. I conti archiviati no.
          </p>
        </>
      )}
    </Screen>
  );
}

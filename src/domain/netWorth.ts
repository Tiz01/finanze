import { balancePoints, dailyTotals, MAX_SERIES_POINTS, thinOut } from './balances';
import { addMonths } from './dates';
import { dailyInvestments, type HoldingSummary } from './investments';
import type { Account, BalancePoint, Holding, HoldingSnapshot, IsoDate, Transaction } from './types';

export const WEALTH_KINDS = ['liquidita', 'investimenti', 'remunerati', 'altri'] as const;
export type WealthKind = (typeof WEALTH_KINDS)[number];

export interface WealthRow {
  account: Account;
  /** Il saldo, più il valore degli strumenti nei conti investimento. */
  cents: number;
}

export interface WealthPart {
  kind: WealthKind;
  cents: number;
  rows: WealthRow[];
}

export interface NetWorth {
  totalCents: number;
  /** Solo le parti che esistono, sempre nello stesso ordine. */
  parts: WealthPart[];
}

/** Ogni conto sta in una parte sola: chi conta come liquidità è liquidità, qualunque sia il tipo. */
function kindOf({ contaComeLiquidita, type }: Account): WealthKind {
  if (contaComeLiquidita) return 'liquidita';
  if (type === 'investimento') return 'investimenti';
  return type === 'remunerato' ? 'remunerati' : 'altri';
}

/** Tutto quello che c'è nei conti in uso, strumenti compresi. */
export function netWorth(accounts: Account[], balances: Map<string, number>, summaries: HoldingSummary[]): NetWorth {
  const parts = new Map<WealthKind, WealthPart>();
  const add = (kind: WealthKind, account: Account, cents: number) => {
    const part = parts.get(kind) ?? { kind, cents: 0, rows: [] };
    const row = part.rows.find((item) => item.account.id === account.id);
    if (row) row.cents += cents;
    else part.rows.push({ account, cents });
    part.cents += cents;
    parts.set(kind, part);
  };

  for (const account of accounts) {
    if (account.archived) continue;
    add(kindOf(account), account, balances.get(account.id) ?? 0);
    const held = summaries.filter(({ holding }) => holding.accountId === account.id);
    // Gli strumenti sono sempre investimenti, anche se la liquidità di quel conto è tra i soldi disponibili.
    if (held.length > 0) add('investimenti', account, held.reduce((sum, { valueCents }) => sum + valueCents, 0));
  }

  const ordered = WEALTH_KINDS.flatMap((kind) => parts.get(kind) ?? []);
  return { totalCents: ordered.reduce((sum, { cents }) => sum + cents, 0), parts: ordered };
}

/**
 * Il patrimonio giorno per giorno, da quando si conosce il saldo di almeno un conto.
 * Un conto entra alla data del suo primo saldo: prima non si sa quanto c'era.
 */
export function dailyNetWorth(
  accounts: Account[],
  transactions: Transaction[],
  holdings: Holding[],
  rows: HoldingSnapshot[],
  today: IsoDate,
): BalancePoint[] {
  const active = accounts.filter(({ archived }) => !archived);
  const first = active.flatMap((account) => balancePoints(account)[0]?.date ?? []).sort()[0];
  if (first === undefined) return [];
  const ids = new Set(active.map(({ id }) => id));
  const invested = new Map(
    dailyInvestments(holdings.filter(({ accountId }) => ids.has(accountId)), rows, today).map(({ cents, date }) => [date, cents]),
  );
  return dailyTotals(active, transactions, first, today).map(({ cents, date }) => ({ date, cents: cents + (invested.get(date) ?? 0) }));
}

/** La parte di serie da disegnare. */
export function netWorthWindow(daily: BalancePoint[], from: IsoDate | null): BalancePoint[] {
  return thinOut(from === null ? daily : daily.filter(({ date }) => date >= from), MAX_SERIES_POINTS);
}

/** Quanto è cambiato in un mese. Null se un mese fa non c'era ancora un saldo. */
export function monthlyChange(daily: BalancePoint[], today: IsoDate): number | null {
  const before = addMonths(today, -1);
  const then = daily.find(({ date }) => date === before);
  const now = daily.at(-1);
  return then && now ? now.cents - then.cents : null;
}

/** I conti entrati dopo l'inizio della serie: spiegano i gradini che non sono guadagni. */
export function lateEntries(accounts: Account[], start: IsoDate): { account: Account; date: IsoDate }[] {
  return accounts
    .flatMap((account) => {
      const date = balancePoints(account)[0]?.date;
      return !account.archived && date !== undefined && date > start ? [{ account, date }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

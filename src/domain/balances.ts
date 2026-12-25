import { addDays, isValidIsoDate } from './dates';
import type { Account, BalancePoint, IsoDate, Transaction } from './types';

/** Di quanto un movimento cambia i conti che tocca. */
export function balanceEffects({ accountId, amountCents, toAccountId, type }: Transaction): [string | undefined, number][] {
  switch (type) {
    case 'entrata':
    case 'rettifica':
      return [[accountId, amountCents]];
    case 'uscita':
      return [[accountId, -amountCents]];
    // Le quote restano sullo stesso conto: cambiano solo i soldi non investiti.
    case 'acquisto':
      return [[accountId, -amountCents]];
    case 'vendita':
      return [[accountId, amountCents]];
    case 'trasferimento':
      return [
        [accountId, -amountCents],
        [toAccountId, amountCents],
      ];
  }
}

/**
 * I saldi non vengono mai salvati: si ricalcolano da saldo iniziale e movimenti.
 * Conta solo ciò che è avvenuto dalla data del saldo iniziale fino ad `asOf`: i movimenti
 * precedenti sono già compresi nel saldo iniziale e restano utili solo per i report.
 */
export function computeBalances(
  accounts: Account[],
  transactions: Transaction[],
  asOf: IsoDate,
): Map<string, number> {
  const balances = new Map<string, number>();
  const startDates = new Map<string, IsoDate>();
  for (const account of accounts) {
    balances.set(account.id, account.initialBalanceCents);
    startDates.set(account.id, account.initialBalanceDate);
  }

  for (const transaction of transactions) {
    if (transaction.date > asOf) continue;
    for (const [accountId, delta] of balanceEffects(transaction)) {
      if (accountId === undefined) continue;
      const start = startDates.get(accountId);
      if (start === undefined || transaction.date < start) continue;
      balances.set(accountId, (balances.get(accountId) ?? 0) + delta);
    }
  }
  return balances;
}

/**
 * Saldo iniziale e data con cui il saldo di un conto risulta `cents` quel giorno.
 * I movimenti di quello stesso giorno contano nel saldo: vanno tolti, o verrebbero contati due volte.
 */
export function balanceFieldsFor(
  account: Account,
  cents: number,
  transactions: Transaction[],
  date: IsoDate,
): Pick<Account, 'initialBalanceCents' | 'initialBalanceDate'> {
  const sameDay = computeBalances([{ ...account, initialBalanceCents: 0, initialBalanceDate: date }], transactions, date);
  return { initialBalanceCents: cents - (sameDay.get(account.id) ?? 0), initialBalanceDate: date };
}

/** Riscrive il saldo a una certa data, tenendo quello di prima: senza, l'andamento passato andrebbe perso. */
export function rewriteBalance(account: Account, cents: number, transactions: Transaction[], date: IsoDate): Account {
  const past = [...(account.pastBalances ?? []), { date: account.initialBalanceDate, cents: account.initialBalanceCents }].filter(
    (point) => point.date < date,
  );
  const { pastBalances: _replaced, ...rest } = account;
  return { ...rest, ...balanceFieldsFor(account, cents, transactions, date), ...(past.length > 0 ? { pastBalances: past } : {}) };
}

/** I saldi scritti di un conto, dal più vecchio: ognuno vale fino al successivo. */
export function balancePoints(account: Account): BalancePoint[] {
  return [...(account.pastBalances ?? []), { date: account.initialBalanceDate, cents: account.initialBalanceCents }];
}

/** Di quanto cambia il saldo di un conto giorno per giorno. Nel primo giorno c'è tutto il primo saldo noto. */
export function balanceChanges(account: Account, transactions: Transaction[]): Map<IsoDate, number> {
  const movements = new Map<IsoDate, number>();
  for (const transaction of transactions) {
    for (const [accountId, delta] of balanceEffects(transaction)) {
      if (accountId === account.id) movements.set(transaction.date, (movements.get(transaction.date) ?? 0) + delta);
    }
  }
  const days = [...movements].sort(([a], [b]) => (a < b ? -1 : 1));

  const changes = new Map<IsoDate, number>();
  const add = (date: IsoDate, delta: number) => changes.set(date, (changes.get(date) ?? 0) + delta);
  let running = 0;
  const points = balancePoints(account);
  points.forEach((point, index) => {
    // Dal saldo calcolato fin qui a quello scritto.
    add(point.date, point.cents - running);
    running = point.cents;
    const until = points[index + 1]?.date;
    for (const [date, delta] of days) {
      if (date < point.date || (until !== undefined && date >= until)) continue;
      add(date, delta);
      running += delta;
    }
  });
  return changes;
}

/** Per poche ore la liquidità di un conto investimento si è scritta in due campi a parte: ora è il saldo del conto. */
export function mergeWrittenCash(account: Account & { cashCents?: unknown; cashDate?: unknown }, transactions: Transaction[]): Account {
  const { cashCents, cashDate, ...rest } = account;
  if (typeof cashCents !== 'number' || !isValidIsoDate(cashDate)) return rest;
  return { ...rest, ...balanceFieldsFor(rest, cashCents, transactions, cashDate) };
}

/** La somma dei conti in uso che contano come liquidità. */
export function liquidityCents(accounts: Account[], balances: Map<string, number>): number {
  let total = 0;
  for (const account of accounts) {
    if (account.contaComeLiquidita && !account.archived) total += balances.get(account.id) ?? 0;
  }
  return total;
}

export type LiquidityPoint = BalancePoint;

export const MAX_SERIES_POINTS = 400;

/** Il totale giorno per giorno di alcuni conti: ognuno entra alla data del suo primo saldo. */
export function dailyTotals(accounts: Account[], transactions: Transaction[], from: IsoDate, to: IsoDate): BalancePoint[] {
  if (accounts.length === 0) return [];
  const changes = new Map<IsoDate, number>();
  for (const account of accounts) {
    for (const [date, delta] of balanceChanges(account, transactions)) changes.set(date, (changes.get(date) ?? 0) + delta);
  }

  const firstDate = accounts.flatMap((account) => balancePoints(account)[0]?.date ?? []).reduce((first, date) => (date < first ? date : first));
  const start = from > firstDate ? from : firstDate;
  if (start > to) return [];

  let running = 0;
  for (const [date, delta] of changes) {
    if (date < start) running += delta;
  }

  const points: BalancePoint[] = [];
  for (let date = start; date <= to; date = addDays(date, 1)) {
    running += changes.get(date) ?? 0;
    points.push({ date, cents: running });
  }
  return points;
}

/**
 * La liquidità giorno per giorno, dalla prima data in cui esiste un saldo.
 * Conta gli stessi conti di `liquidityCents`: un conto entra nella serie alla data del suo saldo iniziale.
 */
export function liquiditySeries(
  accounts: Account[],
  transactions: Transaction[],
  from: IsoDate,
  to: IsoDate,
): LiquidityPoint[] {
  const liquid = accounts.filter((account) => account.contaComeLiquidita && !account.archived);
  return thinOut(dailyTotals(liquid, transactions, from, to), MAX_SERIES_POINTS);
}

/** Tiene al più `limit` punti a distanza regolare, sempre compresi il primo e l'ultimo. */
export function thinOut<T>(points: T[], limit: number): T[] {
  if (points.length <= limit) return points;
  const kept: T[] = [];
  const step = (points.length - 1) / (limit - 1);
  for (let index = 0; index < limit; index += 1) {
    const point = points[Math.round(index * step)];
    if (point !== undefined) kept.push(point);
  }
  return kept;
}

/** Tacche tonde per l'asse dei saldi: passi da 1, 2 o 5 × 10ⁿ che comprendono tutti i valori, mai sotto l'euro. */
export function axisTicks(minCents: number, maxCents: number, count = 4): number[] {
  const rough = Math.max(maxCents - minCents, 300) / (count - 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [power, 2 * power, 5 * power].find((candidate) => candidate >= rough) ?? 10 * power;
  const first = Math.floor(minCents / step) * step;
  const last = Math.max(Math.ceil(maxCents / step) * step, first + step);
  const ticks: number[] = [];
  for (let tick = first; tick <= last; tick += step) ticks.push(tick);
  return ticks;
}

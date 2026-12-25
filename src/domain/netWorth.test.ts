import { describe, expect, it } from 'vitest';
import { computeBalances, liquiditySeries, rewriteBalance } from './balances';
import { summarizeHoldings } from './investments';
import { dailyNetWorth, lateEntries, monthlyChange, netWorth, netWorthWindow } from './netWorth';
import type { Account, Holding, HoldingSnapshot, Transaction } from './types';

const M = 1_000_000;

function account(id: string, type: Account['type'], cents: number, fields: Partial<Account> = {}): Account {
  return {
    id,
    name: id,
    type,
    currency: 'EUR',
    initialBalanceCents: cents,
    initialBalanceDate: '2026-11-01',
    archived: false,
    contaComeLiquidita: type === 'corrente',
    createdAt: '2026-11-01T10:00:00.000Z',
    ...fields,
  };
}

let counter = 0;
function transfer(date: string, amountCents: number, accountId: string, toAccountId: string): Transaction {
  counter += 1;
  return { id: `t${counter}`, date, amountCents, type: 'trasferimento', accountId, toAccountId, createdAt: `${date}T10:00:00.000Z` };
}

const holding: Holding = { id: 'etf', accountId: 'broker', instrument: 'ETF', isin: '', createdAt: '2026-11-01T10:00:00.000Z' };
const rows: HoldingSnapshot[] = [
  { id: 'etf|2026-11-01', holdingId: 'etf', date: '2026-11-01', priceMicros: 100 * M, quantityMicros: 10 * M, avgPriceMicros: 90 * M },
  { id: 'etf|2026-11-03', holdingId: 'etf', date: '2026-11-03', priceMicros: 110 * M },
];
const accounts = [
  account('corrente', 'corrente', 100000),
  account('broker', 'investimento', 5000),
  account('banca', 'remunerato', 200000),
  account('deposito', 'deposito', 30000),
  account('vecchio', 'corrente', 999999, { archived: true }),
];
const today = '2026-11-04';
const total = (list: Account[], transactions: Transaction[] = []) =>
  netWorth(list, computeBalances(list, transactions, today), summarizeHoldings([holding], rows, today));

describe('patrimonio', () => {
  it('somma tutti i conti in uso e gli strumenti, senza quelli archiviati', () => {
    const { parts, totalCents } = total(accounts);
    expect(totalCents).toBe(100000 + 5000 + 110000 + 200000 + 30000);
    expect(parts.map(({ cents, kind }) => [kind, cents])).toEqual([
      ['liquidita', 100000],
      ['investimenti', 115000],
      ['remunerati', 200000],
      ['altri', 30000],
    ]);
  });

  it('spostare soldi tra i propri conti non lo cambia', () => {
    expect(total(accounts, [transfer('2026-11-02', 25000, 'corrente', 'banca')]).totalCents).toBe(total(accounts).totalCents);
  });

  it('un conto che conta come liquidità sta lì, i suoi strumenti restano investimenti', () => {
    const { parts } = total([account('broker', 'investimento', 5000, { contaComeLiquidita: true })]);
    expect(parts.map(({ cents, kind }) => [kind, cents])).toEqual([
      ['liquidita', 5000],
      ['investimenti', 110000],
    ]);
  });
});

describe('andamento del patrimonio', () => {
  it('segue saldi e prezzi giorno per giorno, e finisce sul totale di oggi', () => {
    const daily = dailyNetWorth(accounts, [], [holding], rows, today);
    expect(daily.map(({ cents }) => cents)).toEqual([435000, 435000, 445000, 445000]);
    expect(daily.at(-1)?.cents).toBe(total(accounts).totalCents);
  });

  it('riscrivere la liquidità di un broker non fa sparire quella di prima', () => {
    const broker = account('broker', 'investimento', 5000);
    const rewritten = rewriteBalance(broker, 8000, [], '2026-11-03');
    const daily = dailyNetWorth([rewritten], [], [], [], today);
    expect(daily).toEqual([
      { date: '2026-11-01', cents: 5000 },
      { date: '2026-11-02', cents: 5000 },
      { date: '2026-11-03', cents: 8000 },
      { date: '2026-11-04', cents: 8000 },
    ]);
  });

  it('i movimenti contano ognuno nel suo tratto, anche con più riscritture', () => {
    const base = [account('corrente', 'corrente', 100000), account('broker', 'investimento', 5000)];
    const transactions = [
      transfer('2026-11-02', 1000, 'corrente', 'broker'),
      transfer('2026-11-04', 2000, 'corrente', 'broker'),
    ];
    const once = rewriteBalance(base[1] as Account, 7000, transactions.slice(0, 1), '2026-11-03');
    const twice = rewriteBalance(once, 9500, transactions, '2026-11-04');
    const only = (list: Account[]) => dailyNetWorth(list, transactions, [], [], today).map(({ cents }) => cents);
    expect(only([once])).toEqual([5000, 6000, 7000, 9000]);
    expect(only([twice])).toEqual([5000, 6000, 7000, 9500]);
    expect(computeBalances([twice], transactions, today).get('broker')).toBe(9500);
  });

  it('riscrivere due volte lo stesso giorno tiene solo l’ultima cifra', () => {
    const broker = account('broker', 'investimento', 5000);
    const twice = rewriteBalance(rewriteBalance(broker, 8000, [], '2026-11-03'), 8500, [], '2026-11-03');
    expect(twice.pastBalances).toEqual([{ date: '2026-11-01', cents: 5000 }]);
    expect(twice.initialBalanceCents).toBe(8500);
  });

  it('un conto aggiunto dopo entra alla sua data, e si può dire quale', () => {
    const list = [account('corrente', 'corrente', 1000), account('nuovo', 'corrente', 500, { initialBalanceDate: '2026-11-03' })];
    expect(dailyNetWorth(list, [], [], [], today).map(({ cents }) => cents)).toEqual([1000, 1000, 1500, 1500]);
    expect(lateEntries(list, '2026-11-01').map(({ account: { id }, date }) => [id, date])).toEqual([['nuovo', '2026-11-03']]);
  });

  it('dà la variazione di un mese solo se un mese fa c’era un saldo', () => {
    const list = [account('corrente', 'corrente', 1000)];
    const movements: Transaction[] = [{ id: 'x', date: '2026-12-10', amountCents: 300, type: 'entrata', accountId: 'corrente', categoryId: 'cat-stipendio', createdAt: '2026-12-10T10:00:00.000Z' }];
    expect(monthlyChange(dailyNetWorth(list, movements, [], [], '2026-12-15'), '2026-12-15')).toBe(300);
    expect(monthlyChange(dailyNetWorth(list, movements, [], [], '2026-11-20'), '2026-11-20')).toBeNull();
  });

  it('la finestra parte dal giorno chiesto', () => {
    const daily = dailyNetWorth(accounts, [], [holding], rows, today);
    expect(netWorthWindow(daily, '2026-11-03')).toHaveLength(2);
    expect(netWorthWindow(daily, null)).toHaveLength(4);
  });

  it('senza conti non c’è niente da disegnare', () => {
    expect(dailyNetWorth([], [], [], [], today)).toEqual([]);
  });

  it('anche l’andamento della liquidità tiene i saldi passati', () => {
    const broker = account('broker', 'investimento', 5000, { contaComeLiquidita: true });
    const series = liquiditySeries([rewriteBalance(broker, 8000, [], '2026-11-03')], [], '2026-11-01', today);
    expect(series.map(({ cents }) => cents)).toEqual([5000, 5000, 8000, 8000]);
  });
});

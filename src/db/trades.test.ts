import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildBackup, parseBackup, serializeBackup } from '../domain/backup';
import { computeBalances } from '../domain/balances';
import { transactionsToCsv } from '../domain/csv';
import { accountOverviews, summarizeHoldings } from '../domain/investments';
import { dailyNetWorth } from '../domain/netWorth';
import { summarizePeriod } from '../domain/reports';
import { replayTrades } from '../domain/trades';
import { createAccount, setAccountBalance, updateAccount, type AccountDraft } from './accounts';
import { readAllData, replaceAllData } from './data';
import { db } from './db';
import { createHolding, deleteHolding, recordHistory, recordQuotes, updateHolding } from './investments';
import { addTrade, editTrade, type TradeDraft } from './trades';
import { addTransaction, deleteTransaction } from './transactions';

const today = '2026-12-20';
const M = 1_000_000;

const accountDraft: AccountDraft = {
  name: 'Corrente',
  type: 'corrente',
  currency: 'EUR',
  initialBalanceCents: 100000,
  initialBalanceDate: '2026-11-01',
  archived: false,
  contaComeLiquidita: true,
};

let correnteId = '';
let brokerId = '';
let etfId = '';

beforeEach(async () => {
  await db.delete();
  await db.open();
  correnteId = await createAccount(accountDraft);
  brokerId = await createAccount({ ...accountDraft, name: 'Broker', type: 'investimento', initialBalanceCents: 0, contaComeLiquidita: false });
  etfId = await createHolding(
    { accountId: brokerId, instrument: 'ETF', isin: '' },
    { date: '2026-11-01', quantityMicros: 10 * M, avgPriceMicros: 100 * M, priceMicros: 100 * M },
    today,
  );
});

const buy = (fields: Partial<TradeDraft> = {}): TradeDraft => ({
  holdingId: etfId,
  side: 'acquisto',
  date: '2026-12-10',
  quantityMicros: M,
  priceMicros: 100 * M,
  feeCents: 0,
  ...fields,
});

const payIn = (date: string, amountCents: number) => addTransaction({ type: 'trasferimento', date, amountCents, accountId: correnteId, toAccountId: brokerId });

async function overview() {
  const data = await readAllData();
  const summaries = summarizeHoldings(data.holdings, replayTrades(data.holdingSnapshots, data.transactions).rows, today);
  const [result] = accountOverviews(data.accounts, summaries, computeBalances(data.accounts, data.transactions, today));
  return { quantity: (summaries[0]?.quantityMicros ?? 0) / M, avg: (summaries[0]?.avgPriceMicros ?? 0) / M, cash: result?.cashCents, total: result?.totalCents };
}

describe('acquisti di quote', () => {
  it('alza le quote e abbassa la liquidità: il totale non cambia', async () => {
    await payIn('2026-12-09', 10000);
    expect(await overview()).toEqual({ quantity: 10, avg: 100, cash: 10000, total: 110000 });
    await addTrade(buy(), today);
    expect(await overview()).toEqual({ quantity: 11, avg: 100, cash: 0, total: 110000 });
  });

  it('il conto torna anche registrando l’acquisto prima del versamento', async () => {
    await addTrade(buy(), today);
    expect((await overview()).cash).toBe(-10000);
    await payIn('2026-12-09', 10000);
    expect(await overview()).toEqual({ quantity: 11, avg: 100, cash: 0, total: 110000 });
  });

  it('non è una spesa e non cambia investito e risparmio', async () => {
    await payIn('2026-12-09', 10000);
    const before = summarizePeriod(await readAllData(), '2026-12-01', today);
    await addTrade(buy({ feeCents: 295 }), today);
    expect(summarizePeriod(await readAllData(), '2026-12-01', today)).toEqual(before);
    expect(before.investedCents).toBe(10000);
  });

  it('si annulla, si corregge e si elimina', async () => {
    const undo = await addTrade(buy(), today);
    await undo();
    expect(await db.transactions.count()).toBe(0);

    await addTrade(buy(), today);
    const [movement] = await db.transactions.toArray();
    const undoEdit = await editTrade(movement?.id ?? '', buy({ quantityMicros: 2 * M, feeCents: 100 }), today);
    expect(await overview()).toMatchObject({ quantity: 12, cash: -20100 });
    await undoEdit();
    expect(await overview()).toMatchObject({ quantity: 11, cash: -10000 });

    const restore = await deleteTransaction(movement?.id ?? '');
    expect(await overview()).toMatchObject({ quantity: 10, cash: 0 });
    await restore();
    expect(await overview()).toMatchObject({ quantity: 11, cash: -10000 });
  });

  it('correggendolo dopo aver spostato lo strumento, i soldi restano sul conto di allora', async () => {
    await addTrade(buy(), today);
    const secondId = await createAccount({ ...accountDraft, name: 'Altro broker', type: 'investimento', contaComeLiquidita: false });
    await updateHolding(etfId, { accountId: secondId, instrument: 'ETF', isin: '' }, null, today);
    const [movement] = await db.transactions.toArray();
    await editTrade(movement?.id ?? '', buy({ quantityMicros: 3 * M }), today);
    expect((await db.transactions.toArray())[0]).toMatchObject({ accountId: brokerId, amountCents: 30000 });
  });

  it('rifiuta date future e numeri che non vanno', async () => {
    await expect(addTrade(buy({ date: '2026-12-21' }), today)).rejects.toThrow(/futura/);
    await expect(addTrade(buy({ quantityMicros: 0 }), today)).rejects.toThrow(/quote/);
    await expect(addTrade(buy({ priceMicros: Number.NaN }), today)).rejects.toThrow(/prezzo/);
    await expect(addTrade(buy({ holdingId: 'non-esiste' }), today)).rejects.toThrow(/strumento/);
    expect(await db.transactions.count()).toBe(0);
  });

  it('scrivere le quote a mano dopo un acquisto le corregge, senza contarlo due volte', async () => {
    await addTrade(buy({ date: today }), today);
    await updateHolding(etfId, { accountId: brokerId, instrument: 'ETF', isin: '' }, { date: today, quantityMicros: 11.5 * M, avgPriceMicros: 101 * M, priceMicros: 100 * M }, today);
    expect(await overview()).toMatchObject({ quantity: 11.5, avg: 101, cash: -10000 });
    await addTrade(buy({ date: today }), today);
    expect((await overview()).quantity).toBe(12.5);
  });
});

describe('vendite', () => {
  it('abbassano le quote, alzano la liquidità e dicono il guadagno', async () => {
    await addTrade(buy({ side: 'vendita', quantityMicros: 4 * M, priceMicros: 120 * M, feeCents: 2000 }), today);
    expect(await overview()).toMatchObject({ quantity: 6, avg: 100, cash: 46000 });
    const data = await readAllData();
    const { realized } = replayTrades(data.holdingSnapshots, data.transactions);
    expect([...realized.values()]).toEqual([6000]);
  });

  it('non si vende più di quello che si ha, a quella data', async () => {
    await expect(addTrade(buy({ side: 'vendita', quantityMicros: 11 * M, date: today }), today)).rejects.toThrow('Hai solo 10 quote');
    await addTrade(buy({ date: '2026-12-15' }), today);
    await expect(addTrade(buy({ side: 'vendita', quantityMicros: 11 * M }), today)).rejects.toThrow('A quella data avevi solo 10 quote');
    await addTrade(buy({ side: 'vendita', quantityMicros: 11 * M, date: '2026-12-15' }), today);
    await expect(addTrade(buy({ side: 'vendita', date: today }), today)).rejects.toThrow('Non hai quote da vendere');
  });

  it('correggendo una vendita non conta sé stessa', async () => {
    await addTrade(buy({ side: 'vendita', quantityMicros: 10 * M }), today);
    const [movement] = await db.transactions.toArray();
    await editTrade(movement?.id ?? '', buy({ side: 'vendita', quantityMicros: 9 * M }), today);
    expect((await overview()).quantity).toBe(1);
  });
});

describe('strumento comprato con i soldi del conto', () => {
  it('nasce con l’acquisto e scala la liquidità', async () => {
    await payIn('2026-12-09', 60000);
    const id = await createHolding(
      { accountId: brokerId, instrument: 'Nuovo', isin: '' },
      { date: '2026-12-10', quantityMicros: 5 * M, avgPriceMicros: 100 * M, priceMicros: 104 * M },
      today,
      { paidFromAccount: true },
    );
    const data = await readAllData();
    const summary = summarizeHoldings(data.holdings, replayTrades(data.holdingSnapshots, data.transactions).rows, today).find(({ holding }) => holding.id === id);
    expect(summary).toMatchObject({ quantityMicros: 5 * M, avgPriceMicros: 100 * M, priceMicros: 104 * M, valueCents: 52000 });
    expect((await overview()).cash).toBe(10000);
  });

  it('i prezzi automatici si scrivono come per gli altri', async () => {
    const id = await createHolding(
      { accountId: brokerId, instrument: 'Nuovo', isin: '', quoteSource: 'FUND/1' },
      { date: '2026-12-10', quantityMicros: M, avgPriceMicros: 100 * M, priceMicros: 100 * M },
      today,
      { paidFromAccount: true },
    );
    await recordHistory(id, [{ date: '2026-12-10', priceMicros: 101 * M }, { date: '2026-12-11', priceMicros: 102 * M }], '2026-12-10', today);
    expect(await recordQuotes([{ holdingId: id, date: today, priceMicros: 105 * M }], today)).toBe(1);
    const data = await readAllData();
    const rows = replayTrades(data.holdingSnapshots, data.transactions).rows.filter(({ holdingId }) => holdingId === id);
    expect(rows.map(({ date, priceMicros }) => [date, priceMicros / M])).toEqual([['2026-12-10', 101], ['2026-12-11', 102], [today, 105]]);
  });

  it('eliminandolo se ne vanno anche i suoi acquisti, e si può annullare', async () => {
    await addTrade(buy(), today);
    const before = await readAllData();
    const undo = await deleteHolding(etfId);
    expect(await db.transactions.count()).toBe(0);
    expect((await overview()).cash).toBe(0);
    await undo();
    expect(await readAllData()).toEqual(before);
  });
});

describe('liquidità riscritta', () => {
  it('tiene i saldi di prima, così il patrimonio passato non cambia', async () => {
    await setAccountBalance(brokerId, 7000, '2026-12-01');
    await setAccountBalance(brokerId, 9000, '2026-12-05');
    const account = await db.accounts.get(brokerId);
    expect(account?.pastBalances).toEqual([{ date: '2026-11-01', cents: 0 }, { date: '2026-12-01', cents: 7000 }]);
    const data = await readAllData();
    const daily = dailyNetWorth(data.accounts.filter(({ id }) => id === brokerId), data.transactions, [], [], '2026-12-06');
    expect(daily.map(({ cents }) => cents).slice(-7)).toEqual([0, 7000, 7000, 7000, 7000, 9000, 9000]);
  });

  it('rinominare il conto non li perde, e annullare li rimette', async () => {
    const undo = await setAccountBalance(brokerId, 7000, '2026-12-01');
    const { createdAt: _createdAt, id: _id, pastBalances: _past, ...draft } = (await db.accounts.get(brokerId)) ?? { createdAt: '', id: '' };
    await updateAccount(brokerId, { ...(draft as AccountDraft), name: 'Nuovo nome' });
    expect(await db.accounts.get(brokerId)).toMatchObject({ name: 'Nuovo nome', pastBalances: [{ date: '2026-11-01', cents: 0 }] });
    await undo();
    expect((await db.accounts.get(brokerId))?.pastBalances).toBeUndefined();
  });

  it('un acquisto già compreso nella liquidità scritta dopo non la abbassa', async () => {
    await setAccountBalance(brokerId, 5000, '2026-12-15');
    await addTrade(buy(), today);
    expect((await overview()).cash).toBe(5000);
  });
});

describe('backup ed esportazione', () => {
  it('acquisti e saldi passati tornano uguali', async () => {
    await addTrade(buy({ feeCents: 295 }), today);
    await setAccountBalance(brokerId, 7000, '2026-12-01');
    const data = await readAllData();
    const parsed = parseBackup(serializeBackup(buildBackup(data)));
    if (!parsed.ok) throw new Error(parsed.error);
    await replaceAllData(parsed.backup.data);
    expect(await readAllData()).toEqual(data);
  });

  it('rifiuta acquisti rovinati e saldi passati in disordine', async () => {
    await addTrade(buy(), today);
    const data = await readAllData();
    const errorWith = (change: (copy: typeof data) => void) => {
      const copy = structuredClone(data);
      change(copy);
      const parsed = parseBackup(serializeBackup(buildBackup(copy)));
      return parsed.ok ? '' : parsed.error;
    };
    expect(errorWith((copy) => { copy.holdings = []; copy.holdingSnapshots = []; })).toMatch(/strumento non esiste/);
    expect(errorWith((copy) => { (copy.transactions[0] as { amountCents: number }).amountCents = 5; })).toMatch(/non corrisponde/);
    expect(errorWith((copy) => { (copy.accounts[0] as { pastBalances: unknown }).pastBalances = [{ date: '2027-01-01', cents: 1 }]; })).toMatch(/saldi passati/);
  });

  it('nel foglio esportato si legge cosa si è comprato', async () => {
    await addTrade(buy({ quantityMicros: 605_000, priceMicros: 165_230_000 }), today);
    const { accounts, categories, holdings, transactions } = await readAllData();
    expect(transactionsToCsv(transactions, accounts, categories, holdings)).toContain('2026-12-10;Acquisto quote;99,96;Broker;;;0,605 quote di ETF a 165,23 €;');
  });
});

describe('aggiornamento dalla versione 6', () => {
  it('tiene conti, buste, movimenti e strumenti', async () => {
    await payIn('2026-12-09', 10000);
    const before = await readAllData();
    const stores = Object.fromEntries(db.tables.map(({ name, schema }) => [name, [schema.primKey.src, ...schema.indexes.map(({ src }) => src)].join(', ')]));
    db.close();
    await Dexie.delete('finanze');
    const old = new Dexie('finanze');
    old.version(6).stores(stores);
    await old.open();
    for (const table of old.tables) await table.bulkAdd(before[table.name as keyof typeof before]);
    old.close();
    await db.open();
    expect(db.verno).toBe(7);
    expect(await readAllData()).toEqual(before);
    await addTrade(buy(), today);
    expect((await overview()).quantity).toBe(11);
  });
});

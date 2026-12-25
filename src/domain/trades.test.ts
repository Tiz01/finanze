import { describe, expect, it } from 'vitest';
import { investmentSeries, positionAt, snapshotsByHolding, summarizeHoldings } from './investments';
import { positionAfter, realizedGainCents, replayTrades, tradeAmountCents, tradeInputProblem, writtenAfter } from './trades';
import { validateTransaction } from './transactions';
import type { Holding, HoldingSnapshot, Transaction } from './types';

const etf: Holding = { id: 'etf', accountId: 'broker', instrument: 'ETF', isin: '', createdAt: '2026-01-01T10:00:00.000Z' };
const M = 1_000_000;

function row(date: string, fields: Partial<HoldingSnapshot> = {}): HoldingSnapshot {
  return { id: `etf|${date}`, holdingId: 'etf', date, priceMicros: 100 * M, ...fields };
}

let counter = 0;
function trade(type: 'acquisto' | 'vendita', date: string, quantity: number, price: number, fields: { feeCents?: number; createdAt?: string } = {}): Transaction {
  counter += 1;
  const details = { holdingId: 'etf', quantityMicros: Math.round(quantity * M), priceMicros: Math.round(price * M), feeCents: fields.feeCents ?? 0 };
  return {
    id: `trade-${counter}`,
    date,
    type,
    accountId: 'broker',
    amountCents: tradeAmountCents(type, details),
    trade: details,
    createdAt: fields.createdAt ?? `${date}T12:00:00.000Z`,
  };
}

function positionOn(snapshots: HoldingSnapshot[], trades: Transaction[], date: string) {
  const rows = snapshotsByHolding(replayTrades(snapshots, trades).rows).get('etf') ?? [];
  const position = positionAt(rows, date);
  return position && { quantity: position.quantityMicros / M, avg: position.avgPriceMicros / M };
}

describe('importo di acquisti e vendite', () => {
  it('le commissioni si pagano in più comprando e in meno vendendo', () => {
    const details = { quantityMicros: 2 * M, priceMicros: 100 * M, feeCents: 295 };
    expect(tradeAmountCents('acquisto', details)).toBe(20295);
    expect(tradeAmountCents('vendita', details)).toBe(19705);
  });

  it('arrotonda al centesimo le quote frazionarie', () => {
    // 0,605 × 165,23 = 99,96415
    expect(tradeAmountCents('acquisto', { quantityMicros: 605_000, priceMicros: 165_230_000, feeCents: 0 })).toBe(9996);
  });

  it('dice cosa manca', () => {
    const good = { quantityMicros: M, priceMicros: M, feeCents: 0 };
    expect(tradeInputProblem('acquisto', good)).toBeNull();
    expect(tradeInputProblem('acquisto', { ...good, quantityMicros: 0 })).toMatch(/quante quote/);
    expect(tradeInputProblem('acquisto', { ...good, priceMicros: Number.NaN })).toMatch(/prezzo/);
    expect(tradeInputProblem('acquisto', { ...good, feeCents: -1 })).toMatch(/commissioni/);
    expect(tradeInputProblem('vendita', { ...good, feeCents: 100 })).toMatch(/superano/);
  });
});

describe('quote e prezzo medio', () => {
  it('un acquisto alza le quote e media il prezzo', () => {
    // 13 quote a 101,12 e una a 108,40: (1314,56 + 108,40) / 14 = 101,64
    const next = positionAfter({ quantityMicros: 13 * M, avgPriceMicros: 101_120_000 }, 'acquisto', { quantityMicros: M, priceMicros: 108_400_000, feeCents: 0 });
    expect(next).toEqual({ quantityMicros: 14 * M, avgPriceMicros: 101_640_000 });
  });

  it('le commissioni entrano nel prezzo medio', () => {
    const next = positionAfter({ quantityMicros: 0, avgPriceMicros: 0 }, 'acquisto', { quantityMicros: 10 * M, priceMicros: 100 * M, feeCents: 500 });
    expect(next.avgPriceMicros).toBe(100_500_000);
  });

  it('una vendita toglie quote e lascia il prezzo medio', () => {
    const next = positionAfter({ quantityMicros: 10 * M, avgPriceMicros: 100 * M }, 'vendita', { quantityMicros: 4 * M, priceMicros: 120 * M, feeCents: 0 });
    expect(next).toEqual({ quantityMicros: 6 * M, avgPriceMicros: 100 * M });
    expect(realizedGainCents({ quantityMicros: 10 * M, avgPriceMicros: 100 * M }, { quantityMicros: 4 * M, priceMicros: 120 * M, feeCents: 100 })).toBe(7900);
  });

  it('resta esatto con numeri grandi', () => {
    const next = positionAfter({ quantityMicros: 900_000_000 * M, avgPriceMicros: 1_234_567 }, 'acquisto', { quantityMicros: 1, priceMicros: 1, feeCents: 0 });
    expect(next.quantityMicros).toBe(900_000_000 * M + 1);
    expect(next.avgPriceMicros).toBe(1_234_567);
  });
});

describe('le quote nel tempo', () => {
  const start = row('2026-11-01', { quantityMicros: 10 * M, avgPriceMicros: 100 * M });

  it('senza acquisti restituisce le righe così come sono', () => {
    const snapshots = [start, row('2026-11-05')];
    expect(replayTrades(snapshots, []).rows).toBe(snapshots);
  });

  it('un acquisto vale dal suo giorno in poi', () => {
    const trades = [trade('acquisto', '2026-11-10', 1, 110)];
    expect(positionOn([start], trades, '2026-11-09')?.quantity).toBe(10);
    expect(positionOn([start], trades, '2026-11-10')?.quantity).toBe(11);
    expect(positionOn([start], trades, '2026-12-31')?.quantity).toBe(11);
  });

  it('più acquisti si sommano in ordine di data, anche se registrati al contrario', () => {
    const trades = [trade('acquisto', '2026-12-10', 1, 130), trade('acquisto', '2026-11-10', 1, 110)];
    const position = positionOn([start], trades, '2026-12-31');
    expect(position?.quantity).toBe(12);
    expect(position?.avg).toBeCloseTo((1000 + 110 + 130) / 12, 5);
  });

  it('le quote riscritte a mano più tardi comprendono già gli acquisti di prima', () => {
    const later = row('2026-11-20', { quantityMicros: 15 * M, avgPriceMicros: 102 * M });
    const trades = [trade('acquisto', '2026-11-10', 1, 110), trade('acquisto', '2026-11-25', 1, 120)];
    expect(positionOn([start, later], trades, '2026-11-20')?.quantity).toBe(15);
    expect(positionOn([start, later], trades, '2026-11-30')?.quantity).toBe(16);
  });

  it('nello stesso giorno conta l’ordine in cui sono stati registrati', () => {
    const sameDay = { ...start, positionSetAt: '2026-11-01T10:00:00.000Z' };
    const before = trade('acquisto', '2026-11-01', 1, 100, { createdAt: '2026-11-01T09:00:00.000Z' });
    const after = trade('acquisto', '2026-11-01', 1, 100, { createdAt: '2026-11-01T11:00:00.000Z' });
    expect(positionOn([sameDay], [before], '2026-11-01')?.quantity).toBe(10);
    expect(positionOn([sameDay], [after], '2026-11-01')?.quantity).toBe(11);
    // Senza l'ora, cioè nei dati di prima, l'acquisto è per forza successivo.
    expect(positionOn([start], [before], '2026-11-01')?.quantity).toBe(11);
  });

  it('tiene il prezzo di mercato del giorno, e senza usa quello pagato', () => {
    const trades = [trade('acquisto', '2026-11-05', 1, 110), trade('acquisto', '2026-11-08', 1, 111)];
    const { rows } = replayTrades([start, row('2026-11-05', { priceMicros: 109 * M })], trades);
    expect(rows.map(({ date, priceMicros }) => [date, priceMicros / M])).toEqual([['2026-11-01', 100], ['2026-11-05', 109], ['2026-11-08', 111]]);
  });

  it('calcola il guadagno di ogni vendita con il prezzo medio di quel momento', () => {
    const first = trade('vendita', '2026-11-03', 2, 120);
    const second = trade('vendita', '2026-11-12', 1, 90);
    const { realized } = replayTrades([start], [first, trade('acquisto', '2026-11-10', 2, 140), second]);
    expect(realized.get(first.id)).toBe(4000);
    // 8 quote a 100 e 2 a 140: prezzo medio 108.
    expect(realized.get(second.id)).toBe(-1800);
  });

  it('vendendo tutto lo strumento resta con zero quote', () => {
    const rows = replayTrades([start], [trade('vendita', '2026-11-03', 10, 120)]).rows;
    const [summary] = summarizeHoldings([etf], rows, '2026-11-30');
    expect(summary).toMatchObject({ quantityMicros: 0, valueCents: 0, costCents: 0, gainCents: 0, gainRate: null });
  });

  it('il grafico sale a gradini con gli acquisti', () => {
    const rows = replayTrades([start], [trade('acquisto', '2026-11-03', 5, 100)]).rows;
    expect(investmentSeries([etf], rows, '2026-11-04').map(({ baselineCents }) => baselineCents)).toEqual([100000, 100000, 150000, 150000]);
  });

  it('non tocca gli altri strumenti', () => {
    const other = { ...start, id: 'altro|2026-11-01', holdingId: 'altro' };
    const { rows } = replayTrades([start, other], [trade('acquisto', '2026-11-03', 1, 100)]);
    expect(rows.filter(({ holdingId }) => holdingId === 'altro')).toEqual([other]);
  });

  it('dice se le quote sono state riscritte dopo quel giorno', () => {
    const rows = [start, row('2026-11-05'), row('2026-11-20', { quantityMicros: M, avgPriceMicros: M })];
    expect(writtenAfter(rows, '2026-11-10')).toBe('2026-11-20');
    expect(writtenAfter(rows, '2026-11-20')).toBeNull();
  });
});

describe('controllo del movimento', () => {
  const good = trade('acquisto', '2026-11-10', 1, 110);

  it('accetta un acquisto completo e coerente', () => {
    expect(validateTransaction(good)).toBeNull();
  });

  it('rifiuta un importo che non torna, uno strumento mancante e campi che non c’entrano', () => {
    expect(validateTransaction({ ...good, amountCents: 1 })).toMatch(/non corrisponde/);
    expect(validateTransaction({ ...good, trade: undefined })).toMatch(/strumento/);
    expect(validateTransaction({ ...good, categoryId: 'cat-altro' })).toMatch(/categoria/);
    expect(validateTransaction({ ...good, type: 'uscita', categoryId: 'cat-altro' })).toMatch(/quote/);
  });
});

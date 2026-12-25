import { hasPosition, MICROS_SQUARED_PER_CENT, positionValueCents, snapshotId, snapshotsByHolding } from './investments';
import type { HoldingSnapshot, IsoDate, Trade, Transaction, TransactionType } from './types';

export const TRADE_SIDES = ['acquisto', 'vendita'] as const;
export type TradeSide = (typeof TRADE_SIDES)[number];

export type TradeMovement = Transaction & { type: TradeSide; trade: Trade };

export function isTradeSide(type: TransactionType): type is TradeSide {
  return type === 'acquisto' || type === 'vendita';
}

export function isTrade(transaction: Transaction): transaction is TradeMovement {
  return isTradeSide(transaction.type) && transaction.trade !== undefined;
}

/** Quanto esce dal conto per un acquisto, o quanto entra per una vendita. */
export function tradeAmountCents(side: TradeSide, { feeCents, priceMicros, quantityMicros }: Omit<Trade, 'holdingId'>): number {
  const value = positionValueCents(quantityMicros, priceMicros);
  return side === 'acquisto' ? value + feeCents : value - feeCents;
}

function isPositive(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

/** Il primo problema di quote, prezzo e commissioni, oppure null. */
export function tradeInputProblem(side: TradeSide, trade: Omit<Trade, 'holdingId'>): string | null {
  if (!isPositive(trade.quantityMicros)) return 'Scrivi quante quote, per esempio 12,5';
  if (!isPositive(trade.priceMicros)) return 'Scrivi il prezzo di una quota, per esempio 168,39';
  if (!Number.isSafeInteger(trade.feeCents) || trade.feeCents < 0) return 'Scrivi le commissioni come importo, per esempio 2,95';
  if (tradeAmountCents(side, trade) > 0) return null;
  return side === 'vendita' ? 'Commissioni e tasse superano il valore venduto' : 'L’importo è troppo piccolo';
}

/** Il primo problema di un acquisto o di una vendita, oppure null. */
export function tradeProblem(side: TradeSide, trade: Trade | undefined, amountCents: number): string | null {
  if (typeof trade !== 'object' || trade === null || !trade.holdingId) return 'Manca lo strumento';
  const problem = tradeInputProblem(side, trade);
  if (problem) return problem;
  return amountCents === tradeAmountCents(side, trade) ? null : 'L’importo non corrisponde a quote, prezzo e commissioni';
}

export interface Position {
  quantityMicros: number;
  avgPriceMicros: number;
}

const NO_POSITION: Position = { quantityMicros: 0, avgPriceMicros: 0 };

/**
 * Le quote e il prezzo medio dopo un acquisto o una vendita.
 * Le commissioni di un acquisto entrano nel prezzo medio, così il guadagno è quello vero; una vendita non lo cambia.
 */
export function positionAfter(position: Position, side: TradeSide, trade: Omit<Trade, 'holdingId'>): Position {
  const { avgPriceMicros, quantityMicros } = position;
  if (side === 'vendita') return { quantityMicros: Math.max(0, quantityMicros - trade.quantityMicros), avgPriceMicros };

  const total = quantityMicros + trade.quantityMicros;
  const cost =
    BigInt(quantityMicros) * BigInt(avgPriceMicros) +
    BigInt(trade.quantityMicros) * BigInt(trade.priceMicros) +
    BigInt(trade.feeCents) * MICROS_SQUARED_PER_CENT;
  return { quantityMicros: total, avgPriceMicros: Number((cost + BigInt(total) / 2n) / BigInt(total)) };
}

/** Quanto si è guadagnato o perso vendendo, rispetto al prezzo medio di carico. */
export function realizedGainCents(position: Position, trade: Omit<Trade, 'holdingId'>): number {
  return tradeAmountCents('vendita', trade) - positionValueCents(trade.quantityMicros, position.avgPriceMicros);
}

export interface TradeReplay {
  /** Gli aggiornamenti scritti, più una riga con le quote per ogni giorno di acquisti o vendite. */
  rows: HoldingSnapshot[];
  /** Il guadagno di ogni vendita, per identificatore del movimento. */
  realized: Map<string, number>;
}

function byTime(a: TradeMovement, b: TradeMovement): number {
  return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
}

function replayHolding(holdingId: string, rows: HoldingSnapshot[], trades: TradeMovement[], realized: Map<string, number>): HoldingSnapshot[] {
  const rowByDate = new Map(rows.map((row) => [row.date, row]));
  const tradesByDate = Map.groupBy(trades.toSorted(byTime), ({ date }) => date);
  const dates = [...new Set([...rowByDate.keys(), ...tradesByDate.keys()])].sort();

  let position = NO_POSITION;
  const apply = ({ id, trade, type }: TradeMovement) => {
    if (type === 'vendita') realized.set(id, realizedGainCents(position, trade));
    position = positionAfter(position, type, trade);
  };

  return dates.map((date): HoldingSnapshot => {
    const row = rowByDate.get(date);
    const dayTrades = tradesByDate.get(date) ?? [];
    if (row && hasPosition(row)) {
      // Le quote scritte a mano comprendono già ciò che era stato registrato prima di scriverle.
      const { positionSetAt } = row;
      const isIncluded = ({ createdAt }: TradeMovement) => positionSetAt !== undefined && createdAt <= positionSetAt;
      dayTrades.filter(isIncluded).forEach(apply);
      position = { quantityMicros: row.quantityMicros, avgPriceMicros: row.avgPriceMicros };
      dayTrades.filter((trade) => !isIncluded(trade)).forEach(apply);
      return { ...row, ...position };
    }
    if (dayTrades.length === 0) return row as HoldingSnapshot;
    dayTrades.forEach(apply);
    // Senza un prezzo per quel giorno, il migliore che c'è è quello pagato.
    const priceMicros = row?.priceMicros ?? dayTrades.at(-1)?.trade.priceMicros ?? 0;
    return { id: snapshotId(holdingId, date), holdingId, date, priceMicros, ...position, derived: true };
  });
}

/**
 * Le quote nel tempo: quelle scritte a mano più gli acquisti e le vendite registrati dopo.
 * Non si salvano: togliendo o correggendo un acquisto tornano giuste da sole.
 */
export function replayTrades(snapshots: HoldingSnapshot[], transactions: Transaction[]): TradeReplay {
  const realized = new Map<string, number>();
  const trades = transactions.filter(isTrade);
  if (trades.length === 0) return { rows: snapshots, realized };

  const rowsByHolding = snapshotsByHolding(snapshots);
  const tradesByHolding = Map.groupBy(trades, ({ trade }) => trade.holdingId);
  const rows: HoldingSnapshot[] = [];
  for (const holdingId of new Set([...rowsByHolding.keys(), ...tradesByHolding.keys()])) {
    const own = rowsByHolding.get(holdingId) ?? [];
    const ownTrades = tradesByHolding.get(holdingId);
    rows.push(...(ownTrades ? replayHolding(holdingId, own, ownTrades, realized) : own));
  }
  return { rows, realized };
}

/** Se le quote scritte a mano comprendono già un acquisto fatto quel giorno: in quel caso registrarlo non le cambia. */
export function writtenAfter(rows: HoldingSnapshot[], date: IsoDate): IsoDate | null {
  return rows.findLast((row) => row.date > date && hasPosition(row))?.date ?? null;
}

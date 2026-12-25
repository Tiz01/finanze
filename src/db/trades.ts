import { isValidIsoDate } from '../domain/dates';
import { formatQuotes, positionAt, snapshotsByHolding } from '../domain/investments';
import { isTrade, replayTrades, tradeAmountCents, tradeInputProblem, type TradeSide } from '../domain/trades';
import type { IsoDate, Trade, TransactionDraft } from '../domain/types';
import { db } from './db';
import { tradesOf } from './investments';
import { addTransaction, prepareDraft, type Undo } from './transactions';

export interface TradeDraft extends Trade {
  side: TradeSide;
  date: IsoDate;
}

async function prepareTrade(draft: TradeDraft, today: IsoDate, editedId?: string): Promise<TransactionDraft> {
  const { date, side, ...trade } = draft;
  if (!isValidIsoDate(date)) throw new Error('Data non valida');
  if (date > today) throw new Error('La data non può essere futura');
  const problem = tradeInputProblem(side, trade);
  if (problem) throw new Error(problem);
  const holding = await db.holdings.get(trade.holdingId);
  if (!holding) throw new Error('Lo strumento non esiste più');

  if (side === 'vendita') {
    const snapshots = await db.holdingSnapshots.where('holdingId').equals(holding.id).toArray();
    const others = (await tradesOf(holding.id)).filter(({ id }) => id !== editedId);
    const rows = snapshotsByHolding(replayTrades(snapshots, others).rows).get(holding.id) ?? [];
    const held = positionAt(rows, date)?.quantityMicros ?? 0;
    if (trade.quantityMicros > held) {
      const when = date === today ? '' : 'A quella data ';
      if (held === 0) throw new Error(when ? `${when}non avevi quote` : 'Non hai quote da vendere');
      throw new Error(when ? `${when}avevi solo ${formatQuotes(held)}` : `Hai solo ${formatQuotes(held)}`);
    }
  }
  return prepareDraft({ date, type: side, accountId: holding.accountId, amountCents: tradeAmountCents(side, trade), trade });
}

/** Registra un acquisto o una vendita: quote, prezzo medio e liquidità del conto si ricalcolano da soli. */
export async function addTrade(draft: TradeDraft, today: IsoDate): Promise<Undo> {
  return db.transaction('rw', db.holdings, db.holdingSnapshots, db.transactions, async () =>
    addTransaction(await prepareTrade(draft, today)),
  );
}

export async function editTrade(id: string, draft: TradeDraft, today: IsoDate): Promise<Undo> {
  return db.transaction('rw', db.holdings, db.holdingSnapshots, db.transactions, async () => {
    const previous = await db.transactions.get(id);
    if (!previous || !isTrade(previous)) throw new Error('Il movimento non esiste più');
    const movement = await prepareTrade(draft, today, id);
    // I soldi si erano mossi sul conto di allora, anche se poi lo strumento ha cambiato conto.
    await db.transactions.put({ ...previous, ...movement, accountId: previous.accountId });
    return () => db.transactions.put(previous).then(() => undefined);
  });
}

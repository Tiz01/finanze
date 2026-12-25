import { balanceEffects } from './balances';
import { endOfMonth } from './dates';
import { pendingRecurring } from './recurring';
import type { Account, IsoDate, Recurring, Transaction } from './types';

export interface ForecastItem {
  key: string;
  /** La ricorrenza o il movimento da cui viene. */
  recurring?: Recurring;
  transaction?: Transaction;
  date: IsoDate;
  /** Di quanto cambia la liquidità. */
  cents: number;
  /** Già scaduta ma non ancora confermata. */
  overdue: boolean;
}

export interface Forecast {
  /** L'ultimo giorno del mese. */
  date: IsoDate;
  items: ForecastItem[];
  changeCents: number;
  /** La liquidità di oggi più tutto quello che deve ancora succedere. */
  cents: number;
}

/**
 * La liquidità a fine mese contando solo ciò che si sa già: ricorrenze in arrivo o da confermare
 * e movimenti registrati con una data futura. Le spese di tutti i giorni non si indovinano.
 */
export function forecastLiquidity(
  accounts: Account[],
  transactions: Transaction[],
  recurring: Recurring[],
  liquidityCents: number,
  today: IsoDate,
): Forecast {
  const date = endOfMonth(today);
  const liquid = new Set(accounts.filter(({ archived, contaComeLiquidita }) => contaComeLiquidita && !archived).map(({ id }) => id));
  const effectOf = (movement: Transaction) =>
    balanceEffects(movement).reduce((sum, [accountId, delta]) => (liquid.has(accountId ?? '') ? sum + delta : sum), 0);

  const due = pendingRecurring(recurring, date).flatMap(({ dates, recurring: item }) =>
    dates.map((occurrence): ForecastItem => ({
      key: `${item.id}|${occurrence}`,
      recurring: item,
      date: occurrence,
      cents: effectOf({ ...item.template, id: item.id, date: occurrence, createdAt: '' }),
      overdue: occurrence <= today,
    })),
  );
  const planned = transactions
    .filter((transaction) => transaction.date > today && transaction.date <= date)
    .map((transaction): ForecastItem => ({ key: transaction.id, transaction, date: transaction.date, cents: effectOf(transaction), overdue: false }));

  // Spostare soldi tra due conti disponibili non cambia il totale.
  const items = [...due, ...planned].filter(({ cents }) => cents !== 0).sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  const changeCents = items.reduce((sum, { cents }) => sum + cents, 0);
  return { date, items, changeCents, cents: liquidityCents + changeCents };
}

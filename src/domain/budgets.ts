import { balanceEffects, computeBalances } from './balances';
import { CATEGORY_IDS } from './categories';
import { netAmounts, summarizePeriod, type CountedMovement, type NetAmounts, type ReportData } from './reports';
import { normalizeText } from './transactions';
import type { Account, Budget, IsoDate, Transaction } from './types';

// Identificatori stabili: un backup importato non deve ricrearle due volte.
const DEFAULT_BUDGETS: readonly Budget[] = [
  {
    id: 'busta-svago',
    name: 'Svago + spese',
    kind: 'tetto',
    amountCents: 30000,
    categoryIds: ['cat-ristoranti', 'cat-regali-fatti'],
    order: 1,
  },
  { id: 'busta-viaggi', name: 'Viaggi', kind: 'tetto', amountCents: 20000, categoryIds: ['cat-viaggi'], order: 2 },
  { id: 'busta-previste', name: 'Spese previste', kind: 'tetto', amountCents: 20000, categoryIds: [], order: 3 },
  { id: 'busta-pac', name: 'PAC ETF', kind: 'obiettivo', amountCents: 10000, categoryIds: [], order: 4 },
];

/** Le buste iniziali, senza le categorie che non esistono più. */
export function defaultBudgets(existingCategoryIds: ReadonlySet<string>): Budget[] {
  return DEFAULT_BUDGETS.map((budget) => ({
    ...budget,
    categoryIds: budget.categoryIds.filter((id) => existingCategoryIds.has(id)),
  }));
}

export type BudgetStatus = 'regolare' | 'vicino' | 'superato' | 'in-corso' | 'raggiunto';

/** I soldi veri di una busta che ha un conto suo. */
export interface BudgetPot {
  account: Account;
  /** Quanto c'è sul conto alla fine del periodo. */
  balanceCents: number;
  /** Quanto c'era prima dei movimenti del periodo. */
  openingCents: number;
  /** Messi nel periodo: trasferimenti in arrivo, entrate e rettifiche in più. */
  paidInCents: number;
  /** Spesi nel periodo, al netto dei rimborsi. */
  spentCents: number;
  /** Più buste sullo stesso conto: il saldo non è di una sola. */
  shared: boolean;
}

export interface BudgetProgress {
  budget: Budget;
  /** Speso per un tetto, messo da parte per un obiettivo. */
  usedCents: number;
  /** Quanto resta: per un tetto è negativo se è stato superato. */
  remainingCents: number;
  /** Tra 0 e 1, per disegnare la barra. */
  fill: number;
  status: BudgetStatus;
  /** Null se la busta segue delle categorie, o i conti investimento. */
  pot: BudgetPot | null;
}

const NEAR_LIMIT = 0.85;

function statusOf(budget: Budget, usedCents: number): BudgetStatus {
  if (budget.kind === 'obiettivo') return usedCents >= budget.amountCents ? 'raggiunto' : 'in-corso';
  if (usedCents > budget.amountCents) return 'superato';
  return usedCents >= budget.amountCents * NEAR_LIMIT ? 'vicino' : 'regolare';
}

const NOTHING = { paidInCents: 0, spentCents: 0 };

/**
 * Cosa fa un movimento ai soldi di una busta con un conto suo.
 * «Messi» sono i soldi che ci arrivano per scelta: gli interessi li mette la banca e i rimborsi sono spese che rientrano.
 * Una rettifica in più conta, perché chi aggiorna solo il saldo reale i soldi ce li ha messi lo stesso;
 * in un conto investimento invece è l'andamento del mercato.
 */
function potEffect(transaction: Transaction, account: Account, net: NetAmounts): { paidInCents: number; spentCents: number } {
  const { accountId, amountCents, categoryId, id, reimbursesId, toAccountId, type } = transaction;
  if (type === 'trasferimento') return toAccountId === account.id ? { ...NOTHING, paidInCents: amountCents } : NOTHING;
  if (accountId !== account.id) return NOTHING;
  if (type === 'uscita') return { ...NOTHING, spentCents: net.expense.get(id) ?? 0 };
  if (account.type === 'investimento') return NOTHING;
  if (type === 'rettifica') return { ...NOTHING, paidInCents: Math.max(0, amountCents) };
  const comesBack = reimbursesId !== undefined || categoryId === CATEGORY_IDS.rimborsi || categoryId === CATEGORY_IDS.interessi;
  return type === 'entrata' && !comesBack ? { ...NOTHING, paidInCents: amountCents } : NOTHING;
}

/** Di quanto un movimento cambia il saldo di un conto. */
function effectOn(transaction: Transaction, accountId: string): number {
  return balanceEffects(transaction).reduce((sum, [id, delta]) => (id === accountId ? sum + delta : sum), 0);
}

function within({ date }: Transaction, from: IsoDate, to: IsoDate): boolean {
  return date >= from && date <= to;
}

/**
 * Un tetto somma le spese delle sue categorie, oppure tutte quelle pagate dal suo conto: sempre al netto dei rimborsi.
 * Un obiettivo su un conto somma i soldi che ci si mettono, e un prelievo non cancella quanto si è messo da parte.
 * Senza conto misura i trasferimenti netti verso i conti investimento, come il report.
 */
export function budgetProgress(budgets: Budget[], data: ReportData, from: IsoDate, to: IsoDate): BudgetProgress[] {
  const net = netAmounts(data.transactions);
  const { investedCents } = summarizePeriod(data, from, to, net);
  const inPeriod = data.transactions.filter((transaction) => within(transaction, from, to));
  const balances = computeBalances(data.accounts, data.transactions, to);

  const spentByCategory = new Map<string, number>();
  for (const { categoryId, id, type } of inPeriod) {
    if (type === 'uscita' && categoryId) spentByCategory.set(categoryId, (spentByCategory.get(categoryId) ?? 0) + (net.expense.get(id) ?? 0));
  }

  function flowsOf(account: Account) {
    let paidInCents = 0;
    let spentCents = 0;
    let openingCents = balances.get(account.id) ?? 0;
    for (const transaction of inPeriod) {
      const effect = potEffect(transaction, account, net);
      paidInCents += effect.paidInCents;
      spentCents += effect.spentCents;
      openingCents -= effectOn(transaction, account.id);
    }
    return { paidInCents, spentCents, openingCents };
  }

  return budgets.map((budget) => {
    const account = data.accounts.find(({ id }) => id === budget.accountId);
    const flows = account ? flowsOf(account) : null;
    const usedCents = flows
      ? budget.kind === 'obiettivo'
        ? flows.paidInCents
        : flows.spentCents
      : budget.kind === 'obiettivo'
        ? investedCents
        : budget.categoryIds.reduce((total, id) => total + (spentByCategory.get(id) ?? 0), 0);

    // Nel saldo di un broker mancano i soldi investiti: come «nella busta» direbbe troppo poco.
    const pot =
      account && flows && account.type !== 'investimento'
        ? {
            account,
            ...flows,
            balanceCents: balances.get(account.id) ?? 0,
            shared: budgets.some(({ accountId, id }) => accountId === account.id && id !== budget.id),
          }
        : null;

    const ratio = budget.amountCents > 0 ? usedCents / budget.amountCents : 0;
    return {
      budget,
      usedCents,
      remainingCents: budget.amountCents - usedCents,
      fill: Math.min(1, Math.max(0, ratio)),
      status: statusOf(budget, usedCents),
      pot,
    };
  });
}

/**
 * I movimenti dietro una busta. Con un conto suo sono tutti quelli del conto, così da quanto c'era a inizio periodo
 * si arriva a quanto c'è adesso; altrimenti sono le spese delle categorie, o i soldi investiti.
 */
export function budgetMovements(budget: Budget, data: ReportData, from: IsoDate, to: IsoDate): CountedMovement[] {
  const inPeriod = data.transactions.filter((transaction) => within(transaction, from, to));
  const account = data.accounts.find(({ id }) => id === budget.accountId);
  if (account && account.type !== 'investimento') {
    return inPeriod.flatMap((transaction) => {
      const cents = effectOn(transaction, account.id);
      return cents === 0 ? [] : [{ transaction, cents }];
    });
  }
  if (account && budget.kind === 'obiettivo') {
    return inPeriod.flatMap((transaction) =>
      transaction.type === 'trasferimento' && transaction.toAccountId === account.id ? [{ transaction, cents: transaction.amountCents }] : [],
    );
  }

  if (budget.kind === 'obiettivo') {
    const invested = new Set(data.accounts.filter(({ type }) => type === 'investimento').map(({ id }) => id));
    return inPeriod.flatMap((transaction) => {
      if (transaction.type !== 'trasferimento') return [];
      const entering = invested.has(transaction.toAccountId ?? '');
      if (entering === invested.has(transaction.accountId)) return [];
      return [{ transaction, cents: entering ? transaction.amountCents : -transaction.amountCents }];
    });
  }

  const net = netAmounts(data.transactions);
  const categoryIds = new Set(budget.categoryIds);
  return inPeriod.flatMap((transaction) => {
    const counts = account ? transaction.accountId === account.id : categoryIds.has(transaction.categoryId ?? '');
    return transaction.type === 'uscita' && counts ? [{ transaction, cents: -(net.expense.get(transaction.id) ?? 0) }] : [];
  });
}

export interface LinkSuggestion {
  budget: Budget;
  account: Account;
}

export function linkKey(budgetId: string, accountId: string): string {
  return `${budgetId}|${accountId}`;
}

// Parole che stanno nel nome di qualunque conto o busta: non dicono di cosa si tratta.
const GENERIC_WORDS = new Set(['conto', 'conti', 'corrente', 'carta', 'banca', 'busta', 'soldi', 'demo']);

/** Le parole che contano di un nome, senza la vocale finale: «viaggio» e «viaggi» sono la stessa cosa. */
function keywords(name: string): Set<string> {
  const words = normalizeText(name).split(/[^\p{L}\p{N}]+/u);
  return new Set(words.filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word)).map((word) => word.replace(/[aeio]+$/, '')));
}

function similarity(a: Set<string>, b: Set<string>): number {
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared === 0 ? 0 : (2 * shared) / (a.size + b.size);
}

/**
 * Le buste che si chiamano come un conto ma non sanno quanti soldi ci arrivano: contano solo le spese di una categoria.
 * Se un nome può andare con due conti, o due buste con lo stesso, non si indovina.
 */
export function linkSuggestions(budgets: Budget[], accounts: Account[], dismissed: ReadonlySet<string>): LinkSuggestion[] {
  const linked = new Set(budgets.map(({ accountId }) => accountId));
  const candidates = accounts.filter(({ archived, id, type }) => !archived && type !== 'investimento' && !linked.has(id));
  const pairs = budgets
    .filter(({ accountId, kind }) => kind === 'tetto' && !accountId)
    .flatMap((budget) =>
      candidates.map((account) => ({ budget, account, score: similarity(keywords(budget.name), keywords(account.name)) })),
    )
    .filter(({ score }) => score > 0);

  return pairs.flatMap(({ account, budget, score }) => {
    const rivals = pairs.filter((other) => (other.budget === budget) !== (other.account === account));
    const isBest = rivals.every((other) => other.score < score);
    return isBest && !dismissed.has(linkKey(budget.id, account.id)) ? [{ budget, account }] : [];
  });
}

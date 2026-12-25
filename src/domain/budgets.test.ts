import { describe, expect, it } from 'vitest';
import { budgetMovements, budgetProgress, defaultBudgets, linkKey, linkSuggestions } from './budgets';
import { DEFAULT_CATEGORIES } from './categories';
import type { Account, Budget, Transaction } from './types';

const from = '2026-10-01';
const to = '2026-10-31';

function account(id: string, type: Account['type'] = 'corrente'): Account {
  return {
    id,
    name: id,
    type,
    currency: 'EUR',
    initialBalanceCents: 0,
    initialBalanceDate: '2026-01-01',
    archived: false,
    contaComeLiquidita: type !== 'investimento',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

const accounts = [account('a'), account('b'), account('broker', 'investimento')];

let counter = 0;
function tx(fields: Partial<Transaction> & Pick<Transaction, 'type' | 'amountCents'>): Transaction {
  counter += 1;
  return { id: `t${counter}`, date: '2026-10-15', accountId: 'a', createdAt: '2026-10-15T10:00:00.000Z', ...fields };
}

const tetto: Budget = { id: 'b1', name: 'Svago', kind: 'tetto', amountCents: 30000, categoryIds: ['cat-ristoranti', 'cat-regali-fatti'], order: 1 };
const obiettivo: Budget = { id: 'b2', name: 'PAC', kind: 'obiettivo', amountCents: 10000, categoryIds: [], order: 2 };

function progress(budget: Budget, transactions: Transaction[]) {
  const [result] = budgetProgress([budget], { accounts, categories: [...DEFAULT_CATEGORIES], transactions }, from, to);
  if (!result) throw new Error('Busta mancante');
  return result;
}

const spesa = (amountCents: number, categoryId = 'cat-ristoranti', fields: Partial<Transaction> = {}) =>
  tx({ type: 'uscita', amountCents, categoryId, ...fields });

describe('tetto di spesa', () => {
  it('somma le spese di tutte le sue categorie', () => {
    const result = progress(tetto, [spesa(5000), spesa(7000, 'cat-regali-fatti')]);
    expect(result.usedCents).toBe(12000);
    expect(result.remainingCents).toBe(18000);
    expect(result.fill).toBeCloseTo(0.4);
    expect(result.status).toBe('regolare');
  });

  it('ignora le altre categorie e gli altri mesi', () => {
    const result = progress(tetto, [
      spesa(5000, 'cat-spesa'),
      spesa(5000, 'cat-ristoranti', { date: '2026-09-30' }),
      spesa(5000, 'cat-ristoranti', { date: '2026-11-01' }),
    ]);
    expect(result.usedCents).toBe(0);
  });

  it('conta le spese di qualunque conto', () => {
    expect(progress(tetto, [spesa(5000), spesa(5000, 'cat-ristoranti', { accountId: 'b' })]).usedCents).toBe(10000);
  });

  it('usa gli importi al netto dei rimborsi, anche se il rimborso arriva dopo', () => {
    const cena = spesa(8000);
    const result = progress(tetto, [cena, tx({ type: 'entrata', amountCents: 4000, reimbursesId: cena.id, date: '2026-11-05' })]);
    expect(result.usedCents).toBe(4000);
  });

  it('non conta trasferimenti, entrate e rettifiche', () => {
    const result = progress(tetto, [
      tx({ type: 'trasferimento', amountCents: 5000, toAccountId: 'b' }),
      tx({ type: 'entrata', amountCents: 5000, categoryId: 'cat-ristoranti' }),
      tx({ type: 'rettifica', amountCents: -5000, categoryId: 'cat-ristoranti' }),
    ]);
    expect(result.usedCents).toBe(0);
  });

  it('è vicino dall’85% in su, superato solo oltre il limite', () => {
    expect(progress(tetto, [spesa(25499)]).status).toBe('regolare');
    expect(progress(tetto, [spesa(25500)]).status).toBe('vicino');
    expect(progress(tetto, [spesa(30000)]).status).toBe('vicino');
    expect(progress(tetto, [spesa(30000)]).remainingCents).toBe(0);
    expect(progress(tetto, [spesa(30001)]).status).toBe('superato');
  });

  it('oltre il limite la barra si ferma al massimo e il resto è negativo', () => {
    const result = progress(tetto, [spesa(45000)]);
    expect(result.fill).toBe(1);
    expect(result.remainingCents).toBe(-15000);
  });

  it('senza categorie resta a zero', () => {
    const result = progress({ ...tetto, categoryIds: [] }, [spesa(5000)]);
    expect(result.usedCents).toBe(0);
    expect(result.status).toBe('regolare');
  });
});

describe('obiettivo di risparmio', () => {
  const versamento = (amountCents: number, fields: Partial<Transaction> = {}) =>
    tx({ type: 'trasferimento', amountCents, toAccountId: 'broker', ...fields });

  it('sotto l’obiettivo è in corso, non "verde"', () => {
    const result = progress(obiettivo, [versamento(4000)]);
    expect(result.usedCents).toBe(4000);
    expect(result.remainingCents).toBe(6000);
    expect(result.status).toBe('in-corso');
  });

  it('diventa raggiunto quando arriva all’obiettivo, e resta tale oltre', () => {
    expect(progress(obiettivo, [versamento(10000)]).status).toBe('raggiunto');
    const oltre = progress(obiettivo, [versamento(25000)]);
    expect(oltre.status).toBe('raggiunto');
    expect(oltre.fill).toBe(1);
  });

  it('senza versamenti è in corso, mai superato', () => {
    const result = progress(obiettivo, []);
    expect(result.status).toBe('in-corso');
    expect(result.fill).toBe(0);
  });

  it('non conta i trasferimenti verso conti normali né le spese', () => {
    const result = progress(obiettivo, [tx({ type: 'trasferimento', amountCents: 50000, toAccountId: 'b' }), spesa(5000)]);
    expect(result.usedCents).toBe(0);
  });

  it('un prelievo dal conto investimento riduce il versato', () => {
    const result = progress(obiettivo, [versamento(10000), tx({ type: 'trasferimento', amountCents: 3000, accountId: 'broker', toAccountId: 'a' })]);
    expect(result.usedCents).toBe(7000);
    expect(result.status).toBe('in-corso');
  });

  it('con più prelievi che versamenti la barra resta a zero', () => {
    const result = progress(obiettivo, [tx({ type: 'trasferimento', amountCents: 3000, accountId: 'broker', toAccountId: 'a' })]);
    expect(result.usedCents).toBe(-3000);
    expect(result.fill).toBe(0);
  });

  it('non conta i mesi fuori dal periodo', () => {
    expect(progress(obiettivo, [versamento(10000, { date: '2026-09-30' })]).status).toBe('in-corso');
  });
});

describe('defaultBudgets', () => {
  const all = new Set(DEFAULT_CATEGORIES.map((category) => category.id));

  it('ha le quattro buste iniziali, con il PAC come obiettivo', () => {
    const budgets = defaultBudgets(all);
    expect(budgets.map((budget) => [budget.name, budget.amountCents, budget.kind])).toEqual([
      ['Svago + spese', 30000, 'tetto'],
      ['Viaggi', 20000, 'tetto'],
      ['Spese previste', 20000, 'tetto'],
      ['PAC ETF', 10000, 'obiettivo'],
    ]);
  });

  it('usa solo categorie che esistono tra quelle iniziali', () => {
    for (const budget of defaultBudgets(all)) {
      expect(budget.categoryIds.every((id) => all.has(id))).toBe(true);
    }
    expect(defaultBudgets(all)[0]?.categoryIds.length).toBeGreaterThan(0);
  });

  it('toglie le categorie che non esistono più', () => {
    const without = new Set([...all].filter((id) => id !== 'cat-viaggi'));
    expect(defaultBudgets(without)[1]?.categoryIds).toEqual([]);
  });
});

describe('buste legate a un conto', () => {
  const tettoSuConto: Budget = { ...tetto, categoryIds: [], accountId: 'b' };
  const obiettivoSuConto: Budget = { ...obiettivo, accountId: 'b', amountCents: 20000 };

  it('un tetto conta le uscite del conto qualunque sia la categoria, e solo quelle', () => {
    const result = progress(tettoSuConto, [
      spesa(1000, 'cat-ristoranti', { accountId: 'b' }),
      spesa(2000, 'cat-spesa', { accountId: 'b' }),
      spesa(9900, 'cat-ristoranti', { accountId: 'a' }),
      tx({ type: 'trasferimento', amountCents: 30000, accountId: 'a', toAccountId: 'b' }),
      tx({ type: 'trasferimento', amountCents: 500, accountId: 'b', toAccountId: 'a' }),
    ]);
    expect(result.usedCents).toBe(3000);
    expect(result.remainingCents).toBe(27000);
    expect(result.status).toBe('regolare');
  });

  it('un tetto su un conto è al netto dei rimborsi, ovunque arrivino', () => {
    const cena = spesa(8000, 'cat-ristoranti', { accountId: 'b' });
    const rimborso = tx({ type: 'entrata', amountCents: 3000, accountId: 'a', categoryId: 'cat-rimborsi', reimbursesId: cena.id });
    expect(progress(tettoSuConto, [cena, rimborso]).usedCents).toBe(5000);
  });

  it('un tetto su un conto non guarda le categorie, anche se ne ha', () => {
    const result = progress({ ...tettoSuConto, categoryIds: ['cat-ristoranti'] }, [spesa(700, 'cat-ristoranti', { accountId: 'a' })]);
    expect(result.usedCents).toBe(0);
  });

  it('guarda solo il periodo', () => {
    expect(progress(tettoSuConto, [spesa(1000, 'cat-spesa', { accountId: 'b', date: '2026-09-30' })]).usedCents).toBe(0);
  });

  it('un obiettivo su un conto conta tutti i soldi che ci arrivano e non i prelievi', () => {
    const result = progress(obiettivoSuConto, [
      tx({ type: 'trasferimento', amountCents: 20000, accountId: 'a', toAccountId: 'b' }),
      tx({ type: 'trasferimento', amountCents: 15000, accountId: 'b', toAccountId: 'a' }),
      tx({ type: 'entrata', amountCents: 800, accountId: 'b', categoryId: 'cat-straordinarie' }),
    ]);
    expect(result.usedCents).toBe(20800);
    expect(result.status).toBe('raggiunto');
  });

  it('interessi e rimborsi non sono soldi messi', () => {
    const cena = spesa(4000, 'cat-ristoranti', { accountId: 'b' });
    const result = progress(obiettivoSuConto, [
      cena,
      tx({ type: 'entrata', amountCents: 300, accountId: 'b', categoryId: 'cat-interessi' }),
      tx({ type: 'entrata', amountCents: 500, accountId: 'b', categoryId: 'cat-rimborsi' }),
      tx({ type: 'entrata', amountCents: 1000, accountId: 'b', categoryId: 'cat-rimborsi', reimbursesId: cena.id }),
    ]);
    expect(result.usedCents).toBe(0);
    expect(result.pot?.spentCents).toBe(3000);
    // Sul conto però ci sono: −40 +3 +5 +10.
    expect(result.pot?.balanceCents).toBe(-2200);
  });

  it('chi aggiorna solo il saldo reale i soldi ce li ha messi lo stesso', () => {
    const result = progress(obiettivoSuConto, [
      tx({ type: 'rettifica', amountCents: 25000, accountId: 'b', categoryId: 'cat-non-tracciato' }),
      tx({ type: 'rettifica', amountCents: -500, accountId: 'b', categoryId: 'cat-non-tracciato' }),
    ]);
    expect(result.usedCents).toBe(25000);
    expect(result.pot?.balanceCents).toBe(24500);
  });

  it('un obiettivo su un conto non conta i trasferimenti verso gli altri', () => {
    const result = progress(obiettivoSuConto, [tx({ type: 'trasferimento', amountCents: 10000, accountId: 'a', toAccountId: 'broker' })]);
    expect(result.usedCents).toBe(0);
    expect(result.status).toBe('in-corso');
  });
});

describe('quanto c’è in una busta con un conto suo', () => {
  const viaggi: Budget = { id: 'v', name: 'Viaggi', kind: 'obiettivo', amountCents: 25000, categoryIds: [], accountId: 'b', order: 1 };
  const stipendio = tx({ type: 'trasferimento', amountCents: 25000, accountId: 'a', toAccountId: 'b', date: '2026-10-05' });
  const settembre = tx({ type: 'trasferimento', amountCents: 17000, accountId: 'a', toAccountId: 'b', date: '2026-09-05' });
  const treno = spesa(8000, 'cat-viaggi', { accountId: 'b', date: '2026-10-20' });

  it('mettere 250 € sul conto aggiorna la busta', () => {
    const result = progress(viaggi, [stipendio]);
    expect(result.usedCents).toBe(25000);
    expect(result.status).toBe('raggiunto');
    expect(result.pot).toMatchObject({ balanceCents: 25000, openingCents: 0, paidInCents: 25000, spentCents: 0, shared: false });
  });

  it('tiene insieme quello che c’era, i soldi messi e quelli spesi', () => {
    const result = progress(viaggi, [settembre, stipendio, treno]);
    expect(result.pot).toMatchObject({ openingCents: 17000, paidInCents: 25000, spentCents: 8000, balanceCents: 34000 });
  });

  it('vale anche per un tetto: la misura resta la spesa, ma i soldi messi si vedono', () => {
    const result = progress({ ...viaggi, kind: 'tetto' }, [stipendio, treno]);
    expect(result.usedCents).toBe(8000);
    expect(result.pot).toMatchObject({ paidInCents: 25000, spentCents: 8000, balanceCents: 17000 });
  });

  it('dal saldo di inizio mese si arriva a quello di adesso sommando i movimenti elencati', () => {
    const transactions = [
      settembre,
      stipendio,
      treno,
      tx({ type: 'trasferimento', amountCents: 2000, accountId: 'b', toAccountId: 'a' }),
      tx({ type: 'entrata', amountCents: 300, accountId: 'b', categoryId: 'cat-interessi' }),
      tx({ type: 'rettifica', amountCents: -100, accountId: 'b', categoryId: 'cat-non-tracciato' }),
      spesa(9900, 'cat-viaggi', { accountId: 'a' }),
    ];
    const data = { accounts, categories: [...DEFAULT_CATEGORIES], transactions };
    const pot = progress(viaggi, transactions).pot;
    const listed = budgetMovements(viaggi, data, from, to);
    expect(listed).toHaveLength(5);
    expect((pot?.openingCents ?? 0) + listed.reduce((sum, { cents }) => sum + cents, 0)).toBe(pot?.balanceCents);
  });

  it('un movimento già compreso nel saldo iniziale resta tra i soldi messi', () => {
    // Il conto è stato aggiunto il 20 con i 250 € che erano arrivati il 5.
    const late = { ...account('b'), initialBalanceCents: 25000, initialBalanceDate: '2026-10-20' };
    const data = { accounts: [account('a'), late], categories: [...DEFAULT_CATEGORIES], transactions: [stipendio] };
    const [result] = budgetProgress([viaggi], data, from, to);
    expect(result?.pot).toMatchObject({ paidInCents: 25000, balanceCents: 25000, openingCents: 0 });
  });

  it('se due buste usano lo stesso conto lo dice', () => {
    const data = { accounts, categories: [...DEFAULT_CATEGORIES], transactions: [] };
    const results = budgetProgress([viaggi, { ...viaggi, id: 'w', name: 'Casa' }], data, from, to);
    expect(results.map(({ pot }) => pot?.shared)).toEqual([true, true]);
  });

  it('senza un conto, o con un conto investimento, non c’è un saldo da mostrare', () => {
    expect(progress(tetto, []).pot).toBeNull();
    const pac = progress({ ...viaggi, accountId: 'broker' }, [tx({ type: 'trasferimento', amountCents: 10000, toAccountId: 'broker' })]);
    expect(pac.pot).toBeNull();
    expect(pac.usedCents).toBe(10000);
  });
});

describe('i movimenti dietro una busta', () => {
  const data = (transactions: Transaction[]) => ({ accounts, categories: [...DEFAULT_CATEGORIES], transactions });
  const sum = (budget: Budget, transactions: Transaction[]) =>
    budgetMovements(budget, data(transactions), from, to).reduce((total, { cents }) => total + cents, 0);

  it('per un tetto su categorie sono le spese al netto dei rimborsi', () => {
    const cena = spesa(8000);
    const transactions = [
      cena,
      spesa(1000, 'cat-regali-fatti'),
      spesa(700, 'cat-spesa'),
      spesa(600, 'cat-ristoranti', { date: '2026-09-30' }),
      tx({ type: 'entrata', amountCents: 3000, categoryId: 'cat-rimborsi', reimbursesId: cena.id }),
    ];
    expect(sum(tetto, transactions)).toBe(-progress(tetto, transactions).usedCents);
    expect(sum(tetto, transactions)).toBe(-6000);
  });

  it('per un obiettivo senza conto sono i soldi investiti, prelievi compresi', () => {
    const transactions = [
      tx({ type: 'trasferimento', amountCents: 10000, toAccountId: 'broker' }),
      tx({ type: 'trasferimento', amountCents: 3000, accountId: 'broker', toAccountId: 'a' }),
      tx({ type: 'trasferimento', amountCents: 500, toAccountId: 'b' }),
    ];
    expect(sum(obiettivo, transactions)).toBe(progress(obiettivo, transactions).usedCents);
    expect(sum(obiettivo, transactions)).toBe(7000);
  });

  it('per un obiettivo su un conto investimento sono i soli versamenti', () => {
    const broker = { ...obiettivo, accountId: 'broker' };
    const transactions = [
      tx({ type: 'trasferimento', amountCents: 10000, toAccountId: 'broker' }),
      tx({ type: 'rettifica', amountCents: 900, accountId: 'broker' }),
    ];
    expect(sum(broker, transactions)).toBe(10000);
    expect(progress(broker, transactions).usedCents).toBe(10000);
  });
});

describe('collegare una busta al suo conto', () => {
  const busta = (id: string, name: string, fields: Partial<Budget> = {}): Budget => ({ id, name, kind: 'tetto', amountCents: 20000, categoryIds: [], order: 1, ...fields });
  const conto = (id: string, name: string, fields: Partial<Account> = {}): Account => ({ ...account(id), name, ...fields });
  const names = (budgets: Budget[], list: Account[], dismissed: string[] = []) =>
    linkSuggestions(budgets, list, new Set(dismissed)).map((item) => [item.budget.id, item.account.id]);

  it('riconosce la busta che si chiama come un conto', () => {
    expect(names([busta('v', 'Viaggi')], [conto('1', 'Conto corrente'), conto('2', 'Viaggi')])).toEqual([['v', '2']]);
    expect(names([busta('v', 'Viaggi')], [conto('2', 'Conto viaggio')])).toEqual([['v', '2']]);
    expect(names([busta('v', 'Università')], [conto('2', 'universita')])).toEqual([['v', '2']]);
  });

  it('con più nomi simili sceglie il migliore per ognuna', () => {
    const budgets = [busta('s', 'Svago + spese'), busta('v', 'Viaggi'), busta('p', 'Spese previste')];
    const list = [conto('1', 'Conto svago'), conto('2', 'Viaggi'), conto('3', 'Spese previste')];
    expect(names(budgets, list)).toEqual([['s', '1'], ['v', '2'], ['p', '3']]);
  });

  it('se il nome può andare con due buste non indovina', () => {
    expect(names([busta('s', 'Svago + spese'), busta('p', 'Spese previste')], [conto('1', 'Spese')])).toEqual([]);
    expect(names([busta('v', 'Viaggi')], [conto('1', 'Viaggi'), conto('2', 'Viaggi')])).toEqual([]);
  });

  it('non propone conti generici, archiviati, investimento o già usati da una busta', () => {
    expect(names([busta('c', 'Conto corrente')], [conto('1', 'Conto corrente')])).toEqual([]);
    expect(names([busta('v', 'Viaggi')], [conto('1', 'Viaggi', { archived: true })])).toEqual([]);
    expect(names([busta('v', 'Viaggi')], [conto('1', 'Viaggi', { type: 'investimento' })])).toEqual([]);
    expect(names([busta('v', 'Viaggi'), busta('w', 'Vacanze', { accountId: '1' })], [conto('1', 'Viaggi')])).toEqual([]);
    expect(names([busta('v', 'Viaggi', { accountId: '9' })], [conto('1', 'Viaggi')])).toEqual([]);
  });

  it('una proposta rifiutata non torna', () => {
    expect(names([busta('v', 'Viaggi')], [conto('1', 'Viaggi')], [linkKey('v', '1')])).toEqual([]);
  });
});

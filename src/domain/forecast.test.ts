import { describe, expect, it } from 'vitest';
import { forecastLiquidity } from './forecast';
import type { Account, Recurring, Transaction } from './types';

function account(id: string, contaComeLiquidita: boolean, archived = false): Account {
  return { id, name: id, type: 'corrente', currency: 'EUR', initialBalanceCents: 0, initialBalanceDate: '2026-01-01', archived, contaComeLiquidita, createdAt: '' };
}
const accounts = [account('a', true), account('b', true), account('risparmi', false), account('chiuso', true, true)];

function recurring(id: string, nextDue: string, template: Recurring['template'], fields: Partial<Recurring> = {}): Recurring {
  return { id, name: id, frequency: 'mensile', anchorDate: nextDue, nextDue, active: true, template, ...fields };
}
const rent = recurring('affitto', '2026-12-28', { type: 'uscita', amountCents: 45000, accountId: 'a', categoryId: 'cat-casa' });
const salary = recurring('stipendio', '2026-12-27', { type: 'entrata', amountCents: 140000, accountId: 'a', categoryId: 'cat-stipendio' });
const today = '2026-12-25';
const run = (list: Recurring[], transactions: Transaction[] = [], day = today) => forecastLiquidity(accounts, transactions, list, 100000, day);

describe('liquidità a fine mese', () => {
  it('parte da quella di oggi e aggiunge ciò che deve ancora arrivare', () => {
    const forecast = run([rent, salary]);
    expect(forecast.date).toBe('2026-12-31');
    expect(forecast.items.map(({ cents, date }) => [date, cents])).toEqual([['2026-12-27', 140000], ['2026-12-28', -45000]]);
    expect(forecast.cents).toBe(195000);
  });

  it('conta anche le scadenze non ancora confermate, segnate come tali', () => {
    const gym = recurring('palestra', '2026-11-01', { type: 'uscita', amountCents: 3500, accountId: 'a', categoryId: 'cat-sport-salute' });
    const forecast = run([gym]);
    expect(forecast.items.map(({ date, overdue }) => [date, overdue])).toEqual([['2026-11-01', true], ['2026-12-01', true]]);
    expect(forecast.changeCents).toBe(-7000);
  });

  it('una scadenza di oggi è da confermare, il mese prossimo non conta', () => {
    expect(run([{ ...rent, nextDue: today, anchorDate: today }]).items).toMatchObject([{ overdue: true }]);
    expect(run([{ ...rent, nextDue: '2027-01-01', anchorDate: '2027-01-01' }]).items).toEqual([]);
  });

  it('mettere da parte abbassa la liquidità, spostare tra due conti disponibili no', () => {
    const save = recurring('risparmio', '2026-12-27', { type: 'trasferimento', amountCents: 25000, accountId: 'a', toAccountId: 'risparmi' });
    const move = recurring('sposta', '2026-12-27', { type: 'trasferimento', amountCents: 9900, accountId: 'a', toAccountId: 'b' });
    expect(run([save, move]).items.map(({ cents }) => cents)).toEqual([-25000]);
  });

  it('ignora le ricorrenze in pausa e i conti fuori dalla liquidità o archiviati', () => {
    const outside = { ...rent, template: { ...rent.template, accountId: 'risparmi' } };
    const closed = { ...rent, template: { ...rent.template, accountId: 'chiuso' } };
    expect(run([{ ...rent, active: false }, outside, closed]).items).toEqual([]);
  });

  it('conta i movimenti già registrati con una data futura del mese', () => {
    const movement = (date: string): Transaction => ({ id: date, date, amountCents: 1500, type: 'uscita', accountId: 'a', categoryId: 'cat-altro', createdAt: '' });
    const forecast = run([], [movement('2026-12-20'), movement('2026-12-30'), movement('2027-01-02')]);
    expect(forecast.items.map(({ date }) => date)).toEqual(['2026-12-30']);
    expect(forecast.cents).toBe(98500);
  });

  it('senza niente in arrivo resta quella di oggi', () => {
    expect(run([])).toMatchObject({ items: [], changeCents: 0, cents: 100000 });
  });
});

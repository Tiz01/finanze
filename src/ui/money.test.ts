import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { templateAmountText } from '../domain/recurring';
import { moneyFor } from './money';

describe('importi a occhio aperto e chiuso', () => {
  it('a occhio aperto si leggono come sempre', () => {
    const money = moneyFor(false);
    expect(money.format(123456)).toBe('1.234,56\u00a0€');
    expect(money.formatSigned(500)).toBe('+5,00\u00a0€');
    expect(money.formatRounded(123456)).toBe('1.235\u00a0€');
    expect(money.formatQuotes(12_500_000)).toBe('12,5 quote');
    expect(money.isNegative(-1)).toBe(true);
  });

  it('a occhio chiuso sono tutti uguali: non si capisce né quanto né se è sotto zero', () => {
    const money = moneyFor(true);
    const shown = [0, 1, -1, 999, -123456, 99_999_999_999].flatMap((cents) => [money.format(cents), money.formatSigned(cents), money.formatRounded(cents)]);
    expect(new Set(shown)).toEqual(new Set(['•••••\u00a0€']));
    expect(money.formatQuotes(1_000_000)).toBe(money.formatQuotes(250_000_000));
    expect(money.isNegative(-123456)).toBe(false);
  });

  it('vale anche per le ricorrenze', () => {
    const template = { type: 'uscita', amountCents: 4500, accountId: 'a', categoryId: 'cat-casa' } as const;
    expect(templateAmountText(template, moneyFor(false))).toBe(templateAmountText(template));
    expect(templateAmountText(template, moneyFor(true))).not.toMatch(/\d/);
  });
});

describe('la scelta fatta con l’occhio', () => {
  let saved: Map<string, string>;

  beforeEach(() => {
    saved = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Come riaprire l'app: il modulo riparte da capo, resta solo ciò che il telefono ricorda. */
  async function reopen() {
    vi.resetModules();
    return import('./money');
  }

  it('la prima volta gli importi si vedono', async () => {
    expect((await reopen()).amountsHiddenStore.get()).toBe(false);
  });

  it('resta quella anche riaprendo l’app', async () => {
    (await reopen()).toggleAmounts();
    const app = await reopen();
    expect(app.amountsHiddenStore.get()).toBe(true);
    app.toggleAmounts();
    expect((await reopen()).amountsHiddenStore.get()).toBe(false);
  });

  it('funziona anche se il telefono non può ricordarla', async () => {
    const blocked = () => {
      throw new Error('bloccato');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    const app = await reopen();
    expect(app.amountsHiddenStore.get()).toBe(false);
    app.toggleAmounts();
    expect(app.amountsHiddenStore.get()).toBe(true);
  });
});

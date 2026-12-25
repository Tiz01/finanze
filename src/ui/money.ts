import { formatQuotes } from '../domain/investments';
import { formatCents, formatCentsRounded, formatSignedCents } from '../domain/money';
import { createStore, useStore } from './store';

// Una preferenza di questo telefono, non un dato: resta fuori dal backup e si legge subito,
// così riaprendo l'app a occhio chiuso le cifre non compaiono nemmeno per un attimo.
const STORAGE_KEY = 'finanze-importi-nascosti';

// Sempre uguale: non deve dire nemmeno quante cifre ci sono sotto.
const DOTS = '•••••';
const HIDDEN_AMOUNT = `${DOTS}\u00a0€`;

/** Gli importi come vanno mostrati adesso, coperti oppure no. */
export interface Money {
  hidden: boolean;
  format: (cents: number) => string;
  formatSigned: (cents: number) => string;
  formatRounded: (cents: number) => string;
  /** Anche le quote: il prezzo è pubblico, quindi basterebbero a ricavare il valore. */
  formatQuotes: (micros: number) => string;
  /** Sempre falso a occhio chiuso: il rosso direbbe che il saldo è sotto zero. */
  isNegative: (cents: number) => boolean;
}

const VISIBLE: Money = {
  hidden: false,
  format: (cents) => formatCents(cents),
  formatSigned: (cents) => formatSignedCents(cents),
  formatRounded: formatCentsRounded,
  formatQuotes,
  isNegative: (cents) => cents < 0,
};

const HIDDEN: Money = {
  hidden: true,
  format: () => HIDDEN_AMOUNT,
  formatSigned: () => HIDDEN_AMOUNT,
  formatRounded: () => HIDDEN_AMOUNT,
  formatQuotes: () => `${DOTS} quote`,
  isNegative: () => false,
};

export function moneyFor(hidden: boolean): Money {
  return hidden ? HIDDEN : VISIBLE;
}

function readSaved(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'si';
  } catch {
    return false;
  }
}

export const amountsHiddenStore = createStore(readSaved());

export function toggleAmounts(): void {
  const hidden = !amountsHiddenStore.get();
  amountsHiddenStore.set(hidden);
  try {
    localStorage.setItem(STORAGE_KEY, hidden ? 'si' : 'no');
  } catch {
    // Se il telefono non può ricordarla, la scelta vale finché l'app resta aperta.
  }
}

/** Da usare ovunque si mostri un importo. Fanno eccezione i moduli: lì le cifre si stanno scrivendo. */
export function useMoney(): Money {
  return moneyFor(useStore(amountsHiddenStore));
}

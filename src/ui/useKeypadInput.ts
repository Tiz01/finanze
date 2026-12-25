import { useState } from 'react';
import { applyKeypadKey, centsToKeypadInput, type KeypadKey } from '../domain/money';

/**
 * Quello che si digita sul tastierino. Se c'è già un importo, la prima cifra lo sostituisce:
 * aggiunta in fondo a «24,90» verrebbe ignorata, e in fondo a «300» darebbe un altro numero.
 */
export function useKeypadInput(initialCents = 0) {
  const start = (cents: number) => ({ text: centsToKeypadInput(cents), untouched: cents !== 0 });
  const [state, setState] = useState(() => start(initialCents));

  return {
    input: state.text,
    press: (key: KeypadKey) =>
      setState(({ text, untouched }) => ({ text: applyKeypadKey(untouched && key !== 'back' ? '' : text, key), untouched: false })),
    reset: (cents: number) => setState(start(cents)),
  };
}

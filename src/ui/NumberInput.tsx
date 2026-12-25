import { TextInput } from './controls';

/** Un numero con la tastiera decimale di iOS: quote e prezzi hanno più cifre di un importo. */
export function NumberInput({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return (
    <TextInput
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onFocus={(event) => event.target.select()}
      inputMode="decimal"
      enterKeyHint="done"
      autoComplete="off"
      className="tabular-nums"
    />
  );
}

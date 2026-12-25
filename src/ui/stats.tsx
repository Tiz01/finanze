import type { ReactNode } from 'react';
import { ChevronRight } from './controls';

export function StatGrid({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-2 [&>*:nth-child(even)]:border-l [&>*:nth-child(even)]:border-line [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-line">
      {children}
    </dl>
  );
}

// Cifre proporzionali: quelle a larghezza fissa servono solo quando i numeri stanno in colonna.
export function StatTile({
  label,
  value,
  hint,
  negative = false,
  onPress,
}: {
  label: string;
  value: string;
  hint?: string;
  negative?: boolean;
  /** Se c'è, la cifra si tocca per vedere da cosa è fatta. */
  onPress?: () => void;
}) {
  return (
    <div className="relative min-w-0 px-4 py-3">
      <dt className="flex items-center justify-between gap-1 text-xs text-muted">
        <span className="min-w-0 truncate">{label}</span>
        {onPress && <ChevronRight className="size-4" />}
      </dt>
      <dd className={`text-lg font-semibold ${negative ? 'text-danger' : ''}`}>{value}</dd>
      {hint && <dd className="pt-0.5 text-xs text-muted">{hint}</dd>}
      {onPress && (
        <dd className="absolute inset-0">
          <button type="button" aria-label={`${label}, ${value}: vedi da cosa è fatto`} onClick={onPress} className="size-full active:bg-ink/5" />
        </dd>
      )}
    </div>
  );
}

import { toggleAmounts, useMoney } from './money';

/** L'occhio delle app delle banche: copre o scopre tutti gli importi dell'app. */
export function AmountsToggle({ className = '' }: { className?: string }) {
  const { hidden } = useMoney();
  return (
    <button
      type="button"
      aria-label={hidden ? 'Mostra gli importi' : 'Nascondi gli importi'}
      onClick={toggleAmounts}
      className={`relative flex size-11 shrink-0 items-center justify-center rounded-full text-muted active:bg-bg ${className}`}
    >
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
        <circle cx="12" cy="12" r="2.8" />
        {hidden && (
          <>
            {/* Un tratto del colore dello sfondo stacca la barra dall'occhio. */}
            <path d="M5.4 3.6l15 15" stroke="var(--surface)" strokeWidth="3" />
            <path d="M4 4l16 16" />
          </>
        )}
      </svg>
    </button>
  );
}

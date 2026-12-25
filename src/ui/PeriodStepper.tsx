const ARROW = 'flex size-11 items-center justify-center rounded-full text-accent active:bg-bg disabled:text-line';

export function PeriodStepper({
  label,
  onPrevious,
  onNext,
  canGoNext,
}: {
  label: string;
  onPrevious: () => void;
  onNext: () => void;
  canGoNext: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <button type="button" aria-label="Periodo precedente" onClick={onPrevious} className={ARROW}>
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <h2 className="font-semibold">{label}</h2>
      <button type="button" aria-label="Periodo successivo" onClick={onNext} disabled={!canGoNext} className={ARROW}>
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </div>
  );
}

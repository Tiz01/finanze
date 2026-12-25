import type { ReactNode } from 'react';
import { AmountsToggle } from './AmountsToggle';

interface ScreenProps {
  title?: string;
  /** Sostituisce il titolo: la Home mette qui la liquidità. */
  hero?: ReactNode;
  back?: { href: string; label: string };
  action?: ReactNode;
  /** Mette accanto al titolo l'occhio che nasconde gli importi: va acceso dove ne compaiono. */
  showsAmounts?: boolean;
  children: ReactNode;
}

// Il titolo parte più in basso perché iOS sfoca i primi 32 punti circa sotto la barra di stato.
export function Screen({ title, hero, back, action, showsAmounts = false, children }: ScreenProps) {
  return (
    <>
      <header className="border-b border-line bg-surface pt-safe">
        <div className="flex items-end justify-between gap-3 px-page pt-8 pb-3">
          {/* Se lo spazio manca si stringe il lato destro: il titolo resta intero. */}
          <div className="max-w-full shrink-0">
            {back && (
              <a href={back.href} className="block py-1 text-sm font-medium text-accent">
                ‹ {back.label}
              </a>
            )}
            {hero ?? <h1 className="truncate text-2xl font-bold">{title}</h1>}
          </div>
          {(action || showsAmounts) && (
            <div className="flex min-w-0 items-center justify-end gap-2">
              {action}
              {showsAmounts && <AmountsToggle className="-my-1.5 -mr-2.5" />}
            </div>
          )}
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-bg px-page py-4">{children}</main>
    </>
  );
}

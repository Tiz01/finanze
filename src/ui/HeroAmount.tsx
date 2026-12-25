import { AmountsToggle } from './AmountsToggle';
import { useMoney } from './money';

/** La cifra in testa a una schermata, con accanto l'occhio che la nasconde. */
export function HeroAmount({ label, cents }: { label: string; cents: number }) {
  const money = useMoney();
  const text = money.format(cents);
  return (
    <>
      <div className="flex items-center">
        <h1 className="text-sm font-medium text-muted">{label}</h1>
        {/* Più alto della riga per toccarlo bene, senza allargarla. */}
        <AmountsToggle className="-my-3" />
      </div>
      <p className={`font-bold ${text.length > 11 ? 'text-4xl' : 'text-5xl'} ${money.isNegative(cents) ? 'text-danger' : ''}`}>{text}</p>
    </>
  );
}

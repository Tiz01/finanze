import { formatFullDate, formatShortDate } from '../domain/dates';
import type { Forecast, ForecastItem } from '../domain/forecast';
import type { IsoDate } from '../domain/types';
import { routeHref } from '../router';
import { useMoney } from './money';
import { Sheet } from './Sheet';
import { describeMovement, useRowLookups } from './TransactionRow';

function Row({ title, detail, amount, strong = false }: { title: string; detail?: string; amount: string; strong?: boolean }) {
  return (
    <div className={`flex min-h-12 items-center justify-between gap-3 px-4 py-2 ${strong ? 'font-semibold' : ''}`}>
      <dt className="min-w-0">
        <span className="block truncate">{title}</span>
        {detail && <span className="block truncate text-xs font-normal text-muted">{detail}</span>}
      </dt>
      <dd className="shrink-0 tabular-nums">{amount}</dd>
    </div>
  );
}

/** Come si arriva alla liquidità di fine mese, voce per voce. */
export function ForecastSheet({ forecast, liquidityCents, today, onClose }: { forecast: Forecast; liquidityCents: number; today: IsoDate; onClose: () => void }) {
  const money = useMoney();
  const lookups = useRowLookups();
  const titleOf = ({ recurring, transaction }: ForecastItem) => recurring?.name ?? (transaction ? describeMovement(transaction, lookups, money.formatQuotes).title : '');

  return (
    <Sheet title="A fine mese" onClose={onClose} showsAmounts>
      <dl className="divide-y divide-line rounded-2xl bg-bg">
        <Row title="Liquidità di oggi" amount={money.format(liquidityCents)} />
        {forecast.items.map((item) => (
          <Row
            key={item.key}
            title={titleOf(item)}
            detail={`${formatShortDate(item.date, today)}${item.overdue ? ' · da confermare' : ''}`}
            amount={money.formatSigned(item.cents)}
          />
        ))}
        <Row title={formatFullDate(forecast.date)} amount={money.format(forecast.cents)} strong />
      </dl>
      <p className="px-1 pt-3 text-sm text-muted">
        {forecast.items.length === 0
          ? 'Non c’è niente in arrivo entro fine mese. '
          : 'Conta solo ciò che si sa già: le spese di tutti i giorni non ci sono. '}
        Stipendio, abbonamenti e versamenti fissi si aggiungono in{' '}
        <a href={routeHref('impostazioni/ricorrenze')} onClick={onClose} className="font-semibold text-accent">
          Ricorrenze
        </a>
        .
      </p>
    </Sheet>
  );
}

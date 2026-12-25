import { useMemo, useState } from 'react';
import { useData } from '../db/DataProvider';
import { addTrade, editTrade } from '../db/trades';
import { deleteTransaction } from '../db/transactions';
import { computeBalances } from '../domain/balances';
import { formatFullDate } from '../domain/dates';
import { activeHoldings, formatMicros, parseMicros, positionAt, snapshotAt, snapshotsByHolding } from '../domain/investments';
import { formatCents, formatCentsPlain, formatSignedCents, parseAmount } from '../domain/money';
import { replayTrades, tradeAmountCents, tradeInputProblem, writtenAfter, type TradeSide } from '../domain/trades';
import type { Transaction } from '../domain/types';
import { Button, Field, Segmented, SelectInput, TextInput } from './controls';
import { openNewTransfer } from './entryStore';
import { notify, notifyError } from './feedback';
import { NumberInput } from './NumberInput';
import { Sheet } from './Sheet';
import { useStore } from './store';
import { closeTrade, tradeStore, type TradeRequest } from './tradeStore';
import { useToday } from './useToday';

const SIDE_OPTIONS = [
  { value: 'acquisto', label: 'Ho comprato' },
  { value: 'vendita', label: 'Ho venduto' },
] as const satisfies readonly { value: TradeSide; label: string }[];

export function TradeSheet() {
  const request = useStore(tradeStore);
  if (!request) return null;
  return <TradeForm key={request.mode === 'edit' ? request.transaction.id : 'new'} request={request} />;
}

function PreviewRow({ label, from, to }: { label: string; from?: string; to: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right tabular-nums">
        {from !== undefined && from !== to && <span className="text-muted">{from} → </span>}
        <span className="font-semibold">{to}</span>
      </dd>
    </div>
  );
}

function TradeForm({ request }: { request: TradeRequest }) {
  const { accounts, holdings, holdingSnapshots, transactions } = useData();
  const today = useToday();
  const editing = request.mode === 'edit' ? request.transaction : null;

  const [holdingId, setHoldingId] = useState(request.mode === 'edit' ? request.transaction.trade.holdingId : request.holdingId);
  const [side, setSide] = useState<TradeSide>(request.mode === 'edit' ? request.transaction.type : request.side);
  const [date, setDate] = useState(editing?.date ?? today);
  const [quantityText, setQuantityText] = useState(editing ? formatMicros(editing.trade.quantityMicros) : '');
  // Null finché non lo si scrive: intanto segue il prezzo di quel giorno.
  const [typedPrice, setTypedPrice] = useState(editing ? formatMicros(editing.trade.priceMicros, 2) : null);
  const [feeText, setFeeText] = useState(editing && editing.trade.feeCents > 0 ? formatCentsPlain(editing.trade.feeCents) : '');
  const [error, setError] = useState('');

  const holding = holdings.find(({ id }) => id === holdingId);
  const account = accounts.find(({ id }) => id === (editing?.accountId ?? holding?.accountId));
  const others = useMemo(() => transactions.filter(({ id }) => id !== editing?.id), [transactions, editing?.id]);
  const snapshots = useMemo(() => holdingSnapshots.filter((row) => row.holdingId === holdingId), [holdingSnapshots, holdingId]);
  const rowsBefore = useMemo(() => snapshotsByHolding(replayTrades(snapshots, others).rows).get(holdingId) ?? [], [snapshots, others, holdingId]);

  const choices = activeHoldings(holdings, accounts);
  const severalAccounts = new Set(choices.map(({ accountId }) => accountId)).size > 1;
  const accountName = (id: string) => accounts.find((item) => item.id === id)?.name ?? '';

  const knownPrice = (snapshotAt(rowsBefore, date) ?? rowsBefore[0])?.priceMicros;
  const priceText = typedPrice ?? (knownPrice ? formatMicros(knownPrice, 2) : '');
  const input = {
    quantityMicros: parseMicros(quantityText) ?? 0,
    priceMicros: parseMicros(priceText) ?? 0,
    feeCents: feeText.trim() === '' ? 0 : (parseAmount(feeText) ?? -1),
  };
  const problem = tradeInputProblem(side, input);
  const isBuy = side === 'acquisto';
  const held = positionAt(rowsBefore, date)?.quantityMicros ?? 0;

  // Il risultato vero, calcolato come se il movimento ci fosse già.
  const preview = (() => {
    if (problem || !account) return null;
    const movement: Transaction = {
      id: editing?.id ?? 'anteprima',
      date,
      type: side,
      accountId: account.id,
      amountCents: tradeAmountCents(side, input),
      trade: { holdingId, ...input },
      createdAt: editing?.createdAt ?? new Date().toISOString(),
    };
    const after = [...others, movement];
    const replay = replayTrades(snapshots, after);
    const cashOf = (list: Transaction[]) => computeBalances([account], list, today).get(account.id) ?? 0;
    return {
      amountCents: movement.amountCents,
      gainCents: replay.realized.get(movement.id) ?? 0,
      before: { position: positionAt(rowsBefore, today), cash: cashOf(others) },
      after: { position: positionAt(snapshotsByHolding(replay.rows).get(holdingId) ?? [], today), cash: cashOf(after) },
    };
  })();

  if (!holding || !account) return null;

  async function save() {
    if (problem) return setError(problem);
    const draft = { holdingId, side, date, ...input };
    try {
      const undo = editing ? await editTrade(editing.id, draft, today) : await addTrade(draft, today);
      notify(editing ? 'Movimento modificato' : isBuy ? 'Acquisto registrato' : 'Vendita registrata', undo);
      closeTrade();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Non è stato possibile salvare');
    }
  }

  function remove() {
    if (!editing) return;
    deleteTransaction(editing.id).then((undo) => notify('Movimento eliminato', undo), notifyError);
    closeTrade();
  }

  const quantityWritten = writtenAfter(snapshots.toSorted((a, b) => a.date.localeCompare(b.date)), date);
  const sameQuantity = preview !== null && preview.before.position?.quantityMicros === preview.after.position?.quantityMicros;
  const sameCash = preview !== null && preview.before.cash === preview.after.cash;
  const included = isBuy ? 'questo acquisto è già compreso' : 'questa vendita è già compresa';

  return (
    <Sheet title={editing ? holding.instrument : 'Quote comprate o vendute'} onClose={closeTrade} tall>
      <div className="space-y-3">
        <Segmented options={SIDE_OPTIONS} value={side} onChange={setSide} />
        {!editing && choices.length > 1 && (
          <Field label="Strumento">
            <SelectInput
              value={holdingId}
              onChange={(next) => {
                setHoldingId(next);
                setTypedPrice(null);
              }}
              options={choices.map(({ accountId, id, instrument }) => ({ value: id, label: severalAccounts ? `${instrument} · ${accountName(accountId)}` : instrument }))}
            />
          </Field>
        )}
        {!editing && choices.length <= 1 && <p className="font-medium">{holding.instrument}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Field label={isBuy ? 'Quote comprate' : 'Quote vendute'} hint={isBuy ? undefined : `Ne hai ${formatMicros(held)}`}>
            <NumberInput value={quantityText} onChange={setQuantityText} placeholder="Es. 2,5" />
          </Field>
          <Field label="Prezzo di una quota (€)">
            <NumberInput value={priceText} onChange={setTypedPrice} />
          </Field>
          <Field label={isBuy ? 'Commissioni (€)' : 'Commissioni e tasse (€)'}>
            <NumberInput value={feeText} onChange={setFeeText} placeholder="0" />
          </Field>
          <Field label="Data">
            <TextInput
              type="date"
              value={date}
              max={today}
              onChange={(event) => {
                if (event.target.value) setDate(event.target.value);
              }}
            />
          </Field>
        </div>

        {preview && (
          <dl className="divide-y divide-line rounded-2xl bg-bg text-sm" aria-live="polite">
            <PreviewRow label={isBuy ? 'Hai speso' : 'Hai incassato'} to={formatCents(preview.amountCents)} />
            <PreviewRow label="Quote" from={formatMicros(preview.before.position?.quantityMicros ?? 0)} to={formatMicros(preview.after.position?.quantityMicros ?? 0)} />
            {isBuy ? (
              <PreviewRow
                label="Prezzo medio"
                from={preview.before.position && preview.before.position.quantityMicros > 0 ? `${formatMicros(roundPrice(preview.before.position.avgPriceMicros), 2)} €` : undefined}
                to={`${formatMicros(roundPrice(preview.after.position?.avgPriceMicros ?? 0), 2)} €`}
              />
            ) : (
              <PreviewRow label={preview.gainCents < 0 ? 'Perdita' : 'Guadagno'} to={formatSignedCents(preview.gainCents)} />
            )}
            <PreviewRow label={`Liquidità di ${account.name}`} from={formatCents(preview.before.cash)} to={formatCents(preview.after.cash)} />
          </dl>
        )}
        {preview && sameQuantity && quantityWritten && (
          <p className="text-sm text-muted">Le quote le hai riscritte il {formatFullDate(quantityWritten)}: {included} e non le cambia.</p>
        )}
        {preview && sameCash && (
          <p className="text-sm text-muted">La liquidità l’hai scritta il {formatFullDate(account.initialBalanceDate)}: {included} e non la cambia.</p>
        )}
        {preview && isBuy && !sameCash && preview.after.cash < 0 && (
          <div className="rounded-2xl bg-bg p-3 text-sm">
            <p>La liquidità andrebbe sotto zero: forse manca il versamento su {account.name}.</p>
            <button
              type="button"
              onClick={() => openNewTransfer({ toAccountId: account.id, amountCents: -preview.after.cash })}
              className="min-h-10 font-semibold text-accent"
            >
              Registra il versamento
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button className="w-full" onClick={() => void save()}>
          {editing ? 'Salva modifiche' : isBuy ? 'Registra l’acquisto' : 'Registra la vendita'}
        </Button>
        {editing && (
          <Button variant="dangerOutline" className="w-full" onClick={remove}>
            Elimina
          </Button>
        )}
        <p className="text-sm text-muted">
          {isBuy ? 'Le commissioni entrano nel prezzo medio, così il guadagno è quello vero. ' : ''}
          Per un’obbligazione, le quote sono il nominale diviso 100.
        </p>
      </div>
    </Sheet>
  );
}

/** Al centesimo, come lo mostra il broker: il calcolo tiene comunque tutte le cifre. */
function roundPrice(micros: number): number {
  return Math.round(micros / 10_000) * 10_000;
}

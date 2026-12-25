import type { TradeMovement, TradeSide } from '../domain/trades';
import { createStore } from './store';

export type TradeRequest =
  | { mode: 'new'; holdingId: string; side: TradeSide }
  | { mode: 'edit'; transaction: TradeMovement };

export const tradeStore = createStore<TradeRequest | null>(null);

export function openNewTrade(holdingId: string, side: TradeSide): void {
  tradeStore.set({ mode: 'new', holdingId, side });
}

export function openEditTrade(transaction: TradeMovement): void {
  tradeStore.set({ mode: 'edit', transaction });
}

export function closeTrade(): void {
  tradeStore.set(null);
}

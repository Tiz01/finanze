import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type {
  Account,
  Budget,
  Category,
  Holding,
  HoldingSnapshot,
  ImportProfile,
  ImportRule,
  Recurring,
  Reconciliation,
  Transaction,
} from '../domain/types';
import { replayTrades } from '../domain/trades';
import { readDismissedLinks, SETTING_DEMO, SETTING_DISMISSED_LINKS, SETTING_LAST_BACKUP } from './data';
import { db } from './db';

export interface AppData {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  recurring: Recurring[];
  reconciliations: Reconciliation[];
  budgets: Budget[];
  importProfiles: ImportProfile[];
  importRules: ImportRule[];
  holdings: Holding[];
  /** Gli aggiornamenti salvati, così come sono stati scritti. */
  holdingSnapshots: HoldingSnapshot[];
  /** Gli stessi, con le quote che cambiano a ogni acquisto e vendita: da qui si leggono valori e grafici. */
  positions: HoldingSnapshot[];
  /** Il guadagno di ogni vendita, per identificatore del movimento. */
  realizedGains: ReadonlyMap<string, number>;
  settings: {
    demoLoaded: boolean;
    lastBackupAt?: string;
    /** Le proposte di collegare una busta a un conto che sono state rifiutate. */
    dismissedLinks: ReadonlySet<string>;
  };
}

const DataContext = createContext<AppData | null>(null);

// I dati stanno in memoria per tutta la sessione: il foglio "+" deve aprirsi senza attese.
export function DataProvider({ children }: { children: ReactNode }) {
  const accounts = useLiveQuery(() => db.accounts.toArray());
  const categories = useLiveQuery(() => db.categories.toArray());
  const transactions = useLiveQuery(() => db.transactions.toArray());
  const recurring = useLiveQuery(() => db.recurring.toArray());
  const reconciliations = useLiveQuery(() => db.reconciliations.toArray());
  const budgets = useLiveQuery(() => db.budgets.toArray());
  const importProfiles = useLiveQuery(() => db.importProfiles.toArray());
  const importRules = useLiveQuery(() => db.importRules.toArray());
  const holdings = useLiveQuery(() => db.holdings.toArray());
  const holdingSnapshots = useLiveQuery(() => db.holdingSnapshots.toArray());
  const settings = useLiveQuery(() => db.settings.toArray());

  const value = useMemo<AppData | null>(() => {
    if (
      !accounts ||
      !categories ||
      !transactions ||
      !recurring ||
      !reconciliations ||
      !budgets ||
      !importProfiles ||
      !importRules ||
      !holdings ||
      !holdingSnapshots ||
      !settings
    ) {
      return null;
    }
    const read = (key: string) => settings.find((row) => row.key === key)?.value;
    const lastBackupAt = read(SETTING_LAST_BACKUP);
    const { realized, rows } = replayTrades(holdingSnapshots, transactions);
    return {
      accounts: [...accounts].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      categories: [...categories].sort((a, b) => a.order - b.order),
      transactions,
      recurring,
      reconciliations,
      budgets: [...budgets].sort((a, b) => a.order - b.order),
      importProfiles,
      importRules,
      holdings: [...holdings].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      holdingSnapshots,
      positions: rows,
      realizedGains: realized,
      settings: {
        demoLoaded: read(SETTING_DEMO) === true,
        lastBackupAt: typeof lastBackupAt === 'string' ? lastBackupAt : undefined,
        dismissedLinks: new Set(readDismissedLinks(read(SETTING_DISMISSED_LINKS))),
      },
    };
  }, [accounts, categories, transactions, recurring, reconciliations, budgets, importProfiles, importRules, holdings, holdingSnapshots, settings]);

  // Trasparente: iOS campiona qui il colore della barra di stato, che deve restare quello dell'intestazione.
  if (!value) return <main className="min-h-0 flex-1" />;
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): AppData {
  const data = useContext(DataContext);
  if (!data) throw new Error('useData va usato dentro DataProvider');
  return data;
}

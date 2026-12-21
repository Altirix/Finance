import type { AccountType, InstitutionId } from '@finance/core';
import { createAccount, setManualValue } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import type { ProviderInstrument } from '../src/providers/types';

/* Made-up accounts for local development. Nothing here is anyone's real money. */

const dayBefore = (today: string, days: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

const etf = (name: string, symbol: string): ProviderInstrument => ({
  kind: 'etf',
  name,
  symbol,
  isin: null,
  localId: symbol,
});

export async function addSampleData(db: Database, today: string): Promise<void> {
  const add = (name: string, institution: InstitutionId, type: AccountType, amount: number) =>
    createAccount(db, {
      name,
      institution,
      type,
      currency: 'GBP',
      value: { date: dayBefore(today, 60), amount },
    });

  const isa = await add('Stocks ISA', 'trading212', 'isa_stocks', 1_120_000);
  const pension = await add('Work pension', 'legalandgeneral', 'pension_workplace', 2_300_000);
  await add('Fund account', 'investengine', 'general', 640_000);
  await add('Coins', 'kraken', 'crypto', 215_000);
  await add('Everyday', 'other', 'current', 125_000);
  await setManualValue(db, pension, dayBefore(today, 30), 2_345_000);
  await recordAccountData(
    db,
    { accountId: isa, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      values: [
        { date: dayBefore(today, 30), total: 1_168_050, cash: 5_000 },
        { date: today, total: 1_234_567, cash: 4_567 },
      ],
      holdings: {
        date: today,
        items: [
          {
            instrument: etf('Example World ETF', 'EXWD'),
            quantity: '82.5',
            cost: 760_000,
            value: 850_000,
          },
          {
            instrument: etf('Example UK Shares ETF', 'EXUK'),
            quantity: '310.25',
            cost: 395_000,
            value: 380_000,
          },
        ],
      },
    },
  );
}

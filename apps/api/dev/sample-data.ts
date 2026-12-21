import type { AccountType, InstitutionId, PaymentKind } from '@finance/core';
import { createAccount, setManualValue } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { addPayments, addTransfer } from '../src/db/payments';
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
  const oldPension = await add('Old pension', 'other', 'pension_workplace', 410_000);
  const lifetime = await add('Lifetime ISA', 'ajbell', 'isa_lifetime', 512_000);
  const fund = await add('Fund account', 'investengine', 'general', 640_000);
  await add('Coins', 'kraken', 'crypto', 215_000);
  await add('Everyday', 'other', 'current', 125_000);
  await setManualValue(db, pension, dayBefore(today, 30), 2_755_000);
  for (const days of [75, 45, 15]) {
    await addPayments(db, pension, {
      date: dayBefore(today, days),
      payments: [
        { kind: 'contribution', amount: 16_000 },
        { kind: 'employer_contribution', amount: 24_000 },
        { kind: 'tax_relief', amount: 4_000 },
      ],
    });
  }
  await addPayments(db, isa, {
    date: dayBefore(today, 40),
    payments: [{ kind: 'contribution', amount: 250_000 }],
  });
  await addPayments(db, lifetime, {
    date: dayBefore(today, 50),
    payments: [{ kind: 'contribution', amount: 100_000 }],
  });
  await addPayments(db, lifetime, {
    date: dayBefore(today, 10),
    payments: [{ kind: 'government_bonus', amount: 25_000 }],
  });
  const pay = (accountId: string, kind: PaymentKind, days: number, amount: number) =>
    addPayments(db, accountId, { date: dayBefore(today, days), payments: [{ kind, amount }] });
  for (const [days, paid] of [
    [400, 480_000],
    [765, 300_000],
  ] as const) {
    await pay(isa, 'contribution', days, paid);
    await pay(pension, 'contribution', days, 192_000);
    await pay(pension, 'employer_contribution', days, 288_000);
    await pay(pension, 'tax_relief', days, 48_000);
  }
  await pay(fund, 'contribution', 765, 600_000);
  await pay(fund, 'withdrawal', 400, -150_000);
  await pay(isa, 'withdrawal', 20, -60_000);
  await addTransfer(db, {
    from: { accountId: oldPension, date: dayBefore(today, 35) },
    to: { accountId: pension, date: dayBefore(today, 33) },
    amount: 410_000,
    note: null,
    emptied: true,
  });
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

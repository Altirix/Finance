import {
  DEFAULT_BENCHMARK,
  monthsBefore,
  FULL_STATE_PENSION,
  STAND_INS,
  taxYearOf,
  type AccountType,
  type CompanySector,
  type EntryKind,
  type FundLine,
  type InstitutionId,
  type SpendingCategory,
} from '@finance/core';
import { benchmarkPrices, fundLists, instruments } from '../src/db/schema/index';
import { eq } from 'drizzle-orm';
import { createAccount, setManualValue } from '../src/db/accounts';
import { setTaxBand } from '../src/db/allowances';
import { addBill } from '../src/db/bills';
import type { Database } from '../src/db/client';
import { setMixTarget } from '../src/db/mix';
import { setStandIn } from '../src/db/overlap';
import { addPayments, addTransfer } from '../src/db/payments';
import { recordAccountData } from '../src/db/record';
import { setAccountFee, setFundCharge } from '../src/db/fees';
import { setForecastPlan } from '../src/db/forecast';
import { setGoal } from '../src/db/goals';
import { addSaver, setSaverMoney } from '../src/db/savers';
import { setRule } from '../src/db/spending';
import type {
  ProviderBankPayment,
  ProviderInstrument,
  ProviderOrder,
} from '../src/providers/types';

/* Made-up accounts for local development. Nothing here is anyone's real money. */

const dayBefore = (today: string, days: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

const etf = (name: string, symbol: string, isin: string | null = null): ProviderInstrument => ({
  kind: 'etf',
  name,
  symbol,
  isin,
  localId: symbol,
});

const WORLD = etf('Example World ETF', 'EXWD', 'IE00EXAMPL16');
const UK = etf('Example UK Shares ETF', 'EXUK', 'IE00EXAMPL24');
/** Held in the past only, for the capital gains report. */
const TECH = etf('Example Tech ETF', 'EXTC');
const ENERGY = etf('Example Energy ETF', 'EXEN');
const WEEKS = 60;
/** Every fourth week 400 pounds goes in, and buys both funds. */
const PAYMENT = 40_000;

/** A price in pence that climbs with some bad weeks, the same on every run. */
const priceOn = (week: number, start: number, climb: number, swing: number) =>
  Math.round(
    start * (1 + (climb * week) / WEEKS + swing * Math.sin(week / 4) * Math.cos(week / 9)),
  );

const order = (
  instrument: ProviderInstrument,
  side: 'buy' | 'sell',
  date: string,
  units: number,
  price: number,
): ProviderOrder => ({
  ref: `${instrument.localId}-${side}-${date}`,
  instrument,
  side,
  executedAt: new Date(`${date}T10:00:00Z`),
  quantity: String(units),
  unitPrice: (price / 100).toFixed(2),
  priceCurrency: 'GBP',
  total: units * price,
  fees: 0,
});

/** An ISA read every week for more than a year: payments, orders, dividends and holdings. */
async function addIsaHistory(db: Database, accountId: string, today: string): Promise<void> {
  const target = { accountId, provider: 'sample', source: 'file' as const };
  const funds = [
    { instrument: WORLD, start: 9_000, climb: 0.18, swing: 0.05, units: 60, cost: 540_000 },
    { instrument: UK, start: 1_250, climb: 0.03, swing: 0.06, units: 280, cost: 350_000 },
  ];
  let cash = 20_000;
  // What was bought before the first week, so the orders are complete.
  const before = funds.map(({ instrument, units, cost }) => ({
    ...order(instrument, 'buy', dayBefore(today, WEEKS * 7 + 30), units, 0),
    unitPrice: (cost / units / 100).toFixed(2),
    total: cost,
  }));
  for (let week = 0; week <= WEEKS; week += 1) {
    const date = dayBefore(today, (WEEKS - week) * 7);
    const pays = week > 0 && week % 4 === 0;
    if (pays) cash += PAYMENT;
    const orders = funds.flatMap((fund) => {
      const price = priceOn(week, fund.start, fund.climb, fund.swing);
      const units = pays ? Math.floor(PAYMENT / 2 / price) : 0;
      if (units === 0) return [];
      const total = units * price;
      fund.units += units;
      fund.cost += total;
      cash -= total;
      return order(fund.instrument, 'buy', date, units, price);
    });
    // A part of the UK fund is sold once.
    const sold = week === 46 ? 120 : 0;
    const [, uk] = funds;
    if (sold > 0 && uk !== undefined) {
      const price = priceOn(week, uk.start, uk.climb, uk.swing);
      uk.cost -= Math.round((uk.cost * sold) / uk.units);
      uk.units -= sold;
      cash += sold * price;
      orders.push(order(uk.instrument, 'sell', date, sold, price));
    }
    const dividend = week > 0 && week % 13 === 0 ? 3_150 : 0;
    cash += dividend;
    const items = funds.map((fund) => ({
      instrument: fund.instrument,
      quantity: String(fund.units),
      cost: fund.cost,
      value: fund.units * priceOn(week, fund.start, fund.climb, fund.swing),
    }));
    const flow = { date, instrument: null, note: null };
    await recordAccountData(db, target, {
      currency: 'GBP',
      values: [{ date, total: items.reduce((sum, i) => sum + i.value, cash), cash }],
      holdings: { date, items },
      orders: week === 0 ? before : orders,
      cashFlows: [
        ...(pays
          ? [{ ...flow, ref: `pay-${week}`, kind: 'contribution' as const, amount: PAYMENT }]
          : []),
        ...(dividend > 0
          ? [
              {
                ...flow,
                ref: `dividend-${week}`,
                kind: 'dividend' as const,
                amount: dividend,
                instrument: UK,
              },
            ]
          : []),
      ],
    });
  }
}

/** Two open savers, one of them due every month, and two that could be opened. */
async function addSampleSavers(db: Database, today: string): Promise<void> {
  await setSaverMoney(db, {
    available: 120_000,
    monthly: 40_000,
    easyRate: '4.2',
    easyTaxFree: false,
    taxBand: 'basic',
  });
  const saver = { monthlyMin: 0, withdrawals: true, termMonths: 12, opened: null };
  const open = (days: number, balance: number) => ({
    opened: { endsOn: dayBefore(today, -days), balance, paidMonth: null },
  });
  await addSaver(db, {
    ...saver,
    name: 'Example Bank',
    rate: '7.5',
    monthlyMax: 20_000,
    ...open(140, 140_000),
  });
  await addSaver(db, {
    ...saver,
    name: 'Sample Building Society',
    rate: '6.5',
    monthlyMax: 25_000,
    monthlyMin: 2_500,
    withdrawals: false,
    ...open(260, 100_000),
  });
  await addSaver(db, { ...saver, name: 'Made-up Mutual', rate: '6', monthlyMax: 30_000 });
  await addSaver(db, { ...saver, name: 'Pretend Savings', rate: '4', monthlyMax: 50_000 });
}

/** Months of payments at a bank: wages, bills, shopping and a move into savings. */
async function addSampleSpending(
  db: Database,
  everyday: string,
  savings: string,
  today: string,
): Promise<void> {
  const months = [0, 1, 2, 3].map((back) => monthsBefore(`${today.slice(0, 7)}-01`, back));
  type Line = [day: number, payee: string, category: SpendingCategory | null, amount: number];
  const lines = (back: number): Line[] => [
    [1, 'Sample Lettings', 'home', -78_000],
    [2, 'Example Market', 'groceries', -5_214 - back * 310],
    [4, 'City Rail', 'transport', -2_860],
    [5, 'Example Energy', 'bills', -8_640 + back * 420],
    [6, 'The Corner Cafe', null, -1_180],
    [7, 'Example Fitness', 'health', -2_499],
    [8, 'Transfer', null, -20_000],
    [9, 'Example Market', 'groceries', -6_132 + back * 175],
    [10, 'Made-up Council', 'bills', -14_200],
    [11, 'High Street Clothes', 'shopping', back === 0 ? -5_400 : -3_100],
    [12, 'A Friend', null, back === 0 ? -2_500 : -900 * back],
    [13, 'High Street Clothes', 'shopping', back === 0 ? 1_800 : -1_250],
    [14, 'Sample Cinema', 'leisure', -2_350],
    [18, 'Sample Mobile', 'bills', -1_200],
    [21, 'Example Market', 'groceries', -7_045],
    [24, 'The Corner Cafe', null, -960],
    [28, 'Example Employer', 'income', 215_000],
  ];
  const payments: ProviderBankPayment[] = months.flatMap((month, back) =>
    lines(back).map(([day, payee, category, amount]) => {
      const date = `${month.slice(0, 8)}${String(day).padStart(2, '0')}`;
      const detail = payee === 'Transfer' ? 'Rainy day savings' : null;
      return { ref: `sample-${date}`, date, amount, payee, detail, category };
    }),
  );
  const target = { provider: 'sample', source: 'connection' as const };
  const past = payments.filter((p) => p.date <= today);
  await recordAccountData(
    db,
    { ...target, accountId: everyday },
    { currency: 'GBP', bankPayments: past },
  );
  const moved = past.filter((p) => p.payee === 'Transfer');
  await recordAccountData(
    db,
    { ...target, accountId: savings },
    {
      currency: 'GBP',
      bankPayments: moved.map((p) => ({ ...p, amount: -p.amount, detail: 'Everyday' })),
    },
  );
  await setRule(db, { text: 'Corner Cafe', category: 'eating_out' });
  await setRule(db, { text: 'Sample Cinema', category: 'leisure' });
  for (const [day, name, text, amount] of [
    [1, 'Rent', 'Sample Lettings', -78_000],
    [5, 'Energy', 'Example Energy', -8_500],
    [10, 'Council tax', 'Made-up Council', -14_200],
    [28, 'Wages', 'Example Employer', 215_000],
  ] as const) {
    const startsOn = `${months[3]?.slice(0, 8)}${String(day).padStart(2, '0')}`;
    await addBill(db, { accountId: everyday, name, text, amount, every: 'month', startsOn });
  }
}

/** What the sample funds hold. The rest of each is many small companies that nobody named. */
async function addSampleLists(db: Database, pension: string, today: string): Promise<void> {
  type Company = [name: string, country: string, sector: CompanySector];
  const companies: Company[] = [
    ['Alpine Software', 'US', 'technology'],
    ['Bright Chips', 'US', 'technology'],
    ['Cedar Online', 'US', 'communication'],
    ['Delta Stores', 'US', 'discretionary'],
    ['Eastern Foundry', 'TW', 'technology'],
    ['Fjord Medicines', 'DK', 'health'],
    ['Garnet Bank', 'GB', 'financials'],
    ['Harbour Energy Example', 'GB', 'energy'],
    ['Ivory Consumer Goods', 'GB', 'staples'],
    ['Juniper Mining', 'GB', 'materials'],
    ['Kite Motors', 'JP', 'discretionary'],
    ['Linden Machines', 'DE', 'industrials'],
  ];
  const shares = (weights: readonly number[]): FundLine[] =>
    companies.flatMap(([name, country, sector], i) => {
      const weight = weights[i] ?? 0;
      const line = { kind: 'share' as const, name, isin: null, country, sector };
      return weight === 0 ? [] : { ...line, weight: String(weight) };
    });
  const rest = { name: '', isin: null, sector: null };
  const cash: FundLine = { ...rest, kind: 'cash', country: null, weight: '1' };
  const bond = (country: string, weight: string): FundLine => ({
    ...rest,
    kind: 'bond',
    country,
    weight,
  });
  const asOf = dayBefore(today, 15);
  const kept = { asOf, checkedOn: today, failed: false };
  await db.insert(fundLists).values([
    {
      ...kept,
      isin: WORLD.isin ?? '',
      lines: [...shares([18, 16, 12, 10, 9, 7, 5, 4, 3, 2, 7, 6]), cash],
    },
    {
      ...kept,
      isin: UK.isin ?? '',
      lines: [...shares([0, 0, 0, 0, 0, 0, 34, 27, 22, 16]), cash],
    },
    {
      ...kept,
      isin: STAND_INS.mix_60.isin,
      lines: [
        ...shares([10, 9, 7, 6, 5, 4, 6, 4, 3, 2, 2, 1]),
        bond('US', '18'),
        bond('GB', '14'),
        bond('DE', '8'),
        cash,
      ],
    },
  ]);
  await setStandIn(db, { of: 'account', id: pension, standIn: 'mix_60' });
}

export async function addSampleData(db: Database, today: string): Promise<void> {
  const add = (
    name: string,
    institution: InstitutionId,
    type: AccountType,
    amount: number,
    daysAgo: number,
  ) =>
    createAccount(db, {
      name,
      institution,
      type,
      currency: 'GBP',
      value: { date: dayBefore(today, daysAgo), amount },
    });

  const isa = await add('Stocks ISA', 'trading212', 'isa_stocks', 910_000, WEEKS * 7);
  const pension = await add('Work pension', 'legalandgeneral', 'pension_workplace', 1_850_000, 330);
  const oldPension = await add('Old pension', 'other', 'pension_workplace', 392_000, 200);
  const lifetime = await add('Lifetime ISA', 'ajbell', 'isa_lifetime', 380_000, 120);
  const funds = await add('Fund account', 'investengine', 'general', 640_000, 210);
  const coins = await add('Coins', 'kraken', 'crypto', 215_000, 150);
  const savings = await add('Rainy day savings', 'other', 'savings', 1_450_000, 200);
  const everyday = await add('Everyday', 'other', 'current', 125_000, 12);
  const home = await add('Home', 'other', 'home', 28_500_000, 400);
  const mortgage = await add('Mortgage', 'other', 'mortgage', -19_840_000, 400);
  await add('Credit card', 'other', 'credit_card', -64_250, 12);
  await setManualValue(db, home, dayBefore(today, 40), 29_250_000);
  for (const [days, owed] of [
    [280, 19_610_000],
    [160, 19_375_000],
    [40, 19_140_000],
  ] as const) {
    await setManualValue(db, mortgage, dayBefore(today, days), -owed);
  }
  await addIsaHistory(db, isa, today);

  // A pension typed in every three months, with a payment each month and an old one moved into it.
  await setManualValue(db, pension, dayBefore(today, 240), 1_968_000);
  await setManualValue(db, pension, dayBefore(today, 150), 2_041_500);
  await setManualValue(db, pension, dayBefore(today, 30), 2_680_000);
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
  await addPayments(db, lifetime, {
    date: dayBefore(today, 50),
    payments: [{ kind: 'contribution', amount: 100_000 }],
  });
  await addPayments(db, lifetime, {
    date: dayBefore(today, 10),
    payments: [{ kind: 'government_bonus', amount: 25_000 }],
  });
  await setManualValue(db, lifetime, dayBefore(today, 5), 512_000);
  for (const [days, amount] of [
    [160, 5_310],
    [130, 5_335],
    [100, 5_358],
    [70, 5_382],
    [40, 5_407],
    [10, 5_431],
  ] as const) {
    await addPayments(db, savings, {
      date: dayBefore(today, days),
      payments: [{ kind: 'interest', amount }],
    });
  }
  await addPayments(db, funds, {
    date: dayBefore(today, 20),
    payments: [{ kind: 'interest', amount: 1_264 }],
  });
  const pay = (accountId: string, kind: EntryKind, days: number, amount: number) =>
    addPayments(db, accountId, { date: dayBefore(today, days), payments: [{ kind, amount }] });
  for (const [days, paid] of [
    [430, 480_000],
    [765, 300_000],
  ] as const) {
    await pay(isa, 'contribution', days, paid);
    await pay(pension, 'contribution', days, 192_000);
    await pay(pension, 'employer_contribution', days, 288_000);
    await pay(pension, 'tax_relief', days, 48_000);
  }
  await pay(funds, 'contribution', 765, 600_000);
  await pay(funds, 'withdrawal', 400, -150_000);
  await addTransfer(db, {
    from: { accountId: oldPension, date: dayBefore(today, 35) },
    to: { accountId: pension, date: dayBefore(today, 33) },
    amount: 410_000,
    note: null,
    emptied: true,
  });
  await recordAccountData(
    db,
    { accountId: pension, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      cashFlows: Array.from({ length: 8 }, (_, i) => ({
        ref: `pension-${i}`,
        kind: i % 2 === 0 ? ('contribution' as const) : ('employer_contribution' as const),
        date: dayBefore(today, 320 - i * 30),
        amount: 32_000,
        instrument: null,
        note: null,
      })),
    },
  );
  await recordAccountData(
    db,
    { accountId: funds, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      values: [{ date: dayBefore(today, 60), total: 662_400, cash: 0 }],
      holdings: {
        date: dayBefore(today, 60),
        items: [{ instrument: WORLD, quantity: '65', cost: null, value: 662_400 }],
      },
      // Sold in part and bought back within 30 days, so the share matching rules show.
      orders: [
        order(WORLD, 'buy', dayBefore(today, 215), 70, 9_100),
        order(WORLD, 'sell', dayBefore(today, 100), 25, 9_900),
        { ...order(WORLD, 'buy', dayBefore(today, 85), 20, 9_700), fees: 595 },
        order(TECH, 'buy', dayBefore(today, 760), 40, 7_500),
        order(TECH, 'sell', dayBefore(today, 60), 40, 17_100),
        order(ENERGY, 'buy', dayBefore(today, 700), 80, 3_000),
        order(ENERGY, 'sell', dayBefore(today, 400), 20, 2_400),
        order(ENERGY, 'sell', dayBefore(today, 45), 60, 2_100),
      ],
      cashFlows: [140, 50].map((days) => ({
        ref: `fund-dividend-${days}`,
        kind: 'dividend' as const,
        date: dayBefore(today, days),
        amount: 31_000,
        instrument: WORLD,
        note: null,
      })),
    },
  );
  await setTaxBand(db, taxYearOf(today), 'higher');
  await setManualValue(db, coins, dayBefore(today, 5), 189_400);
  await addSampleLists(db, pension, today);
  await setMixTarget(db, { shares: 70, bonds: 15, cash: 15, crypto: 0 });
  await addSampleSavers(db, today);
  await addSampleSpending(db, everyday, savings, today);
  // The fee of the AJ Bell account is the published one, and the charge of the UK fund is not known.
  await setAccountFee(db, pension, { rate: '0.4', most: null, fixed: 0 });
  const [world] = await db.select().from(instruments).where(eq(instruments.name, WORLD.name));
  if (world !== undefined) await setFundCharge(db, world.id, '0.22');
  const goalYear = Number(today.slice(0, 4)) + 3;
  await setGoal(db, lifetime, {
    name: 'House deposit',
    target: 1_500_000,
    date: `${goalYear}-06-01`,
    growth: '3',
  });
  await setGoal(db, savings, {
    name: 'Emergency fund',
    target: 1_600_000,
    date: `${goalYear - 1}-03-01`,
    growth: '0',
  });
  await setForecastPlan(db, {
    bornOn: '1985-05-20',
    stopAge: 60,
    untilAge: 95,
    spending: 2_400_000,
    pensionMonthly: 60_000,
    otherMonthly: 45_000,
    statePension: FULL_STATE_PENSION,
    statePensionAge: 68,
    pensionAge: 57,
    growth: '4',
    swing: '15',
    countSavings: true,
    countCrypto: false,
    scottishTax: false,
  });
  // A year of a made-up index: the price service needs a key, which a sample has not.
  await db.insert(benchmarkPrices).values(
    Array.from({ length: 366 }, (_, day) => ({
      benchmark: DEFAULT_BENCHMARK,
      date: dayBefore(today, 365 - day),
      price: (priceOn(8 + day / 7, 10_000, 0.12, 0.04) / 100).toFixed(2),
    })),
  );
}

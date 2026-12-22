import { normalizeDecimal, type ForecastAnswer, type ForecastInput } from '@finance/core';
import type { Database } from './client';
import { forecastPlan } from './schema/index';

export async function readForecastPlan(db: Database): Promise<ForecastAnswer> {
  const [row] = await db.select().from(forecastPlan);
  if (row === undefined) return { plan: null };
  return {
    plan: {
      bornOn: row.bornOn,
      stopAge: row.stopAge,
      untilAge: row.untilAge,
      spending: row.spendingMinor,
      pensionMonthly: row.pensionMonthlyMinor,
      otherMonthly: row.otherMonthlyMinor,
      statePension: row.statePensionMinor,
      statePensionAge: row.statePensionAge,
      pensionAge: row.pensionAge,
      growth: normalizeDecimal(row.growth),
      swing: normalizeDecimal(row.swing),
      countSavings: row.countSavings,
      countCrypto: row.countCrypto,
      scottishTax: row.scottishTax,
    },
  };
}

export async function setForecastPlan(db: Database, plan: ForecastInput): Promise<void> {
  const { spending, pensionMonthly, otherMonthly, statePension, ...same } = plan;
  const row = {
    ...same,
    spendingMinor: spending,
    pensionMonthlyMinor: pensionMonthly,
    otherMonthlyMinor: otherMonthly,
    statePensionMinor: statePension,
  };
  await db
    .insert(forecastPlan)
    .values(row)
    .onConflictDoUpdate({ target: forecastPlan.id, set: row });
}

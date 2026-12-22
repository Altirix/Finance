import { londonDay, scaledToDecimal, type ImportReport } from '@finance/core';
import { eq, inArray } from 'drizzle-orm';
import type { Database, Transaction } from '../db/client';
import { hasDataFrom, recordAccountData } from '../db/record';
import { accounts, cashFlows, instruments, orders } from '../db/schema/index';
import { notFound, Refusal } from '../http/errors';
import { advance, noPositions } from '../ledger/positions';
import { ledgerOf, revalue } from '../ledger/revalue';
import { FileProblem, type AccountData, type ProviderCashFlow } from '../providers/types';
import { daysOf, readImportFile, type ImportFile, type ReadFile } from './read-file';

/** Ends a preview: what it stored is rolled back. */
class PreviewDone extends Error {
  constructor(readonly report: ImportReport) {
    super('preview');
  }
}

const refsOf = (rows: readonly { ref: string }[]) => new Set(rows.map((r) => r.ref));

const paymentKey = (f: { kind: string; date: string; amount: number }) =>
  `${f.kind}|${f.date}|${f.amount}`;

/**
 * The cash flows less those that were typed in by hand: the same kind, day and amount. Each typed
 * one stands for one row, so a second equal payment in the file still counts.
 */
function withoutTyped(
  flows: readonly ProviderCashFlow[],
  typed: readonly { kind: string; date: string; amount: number }[],
): ProviderCashFlow[] {
  const left = new Map<string, number>();
  for (const f of typed) left.set(paymentKey(f), (left.get(paymentKey(f)) ?? 0) + 1);
  return flows.filter((flow) => {
    const count = left.get(paymentKey(flow)) ?? 0;
    left.set(paymentKey(flow), count - 1);
    return count <= 0;
  });
}

function countNew(refs: ReadonlySet<string>, stored: ReadonlySet<string>) {
  const known = [...refs].filter((ref) => stored.has(ref)).length;
  return { added: refs.size - known, known };
}

/**
 * Stores what the files say about one account, all of them or none, and works out its holdings and
 * values. Files may overlap and may be imported again: only what is new is added. With `preview`
 * nothing is kept, and the report says what an import would do.
 */
export async function importFiles(
  db: Database,
  input: { accountId: string; files: readonly ImportFile[]; now: Date; preview: boolean },
): Promise<ImportReport> {
  const { accountId, preview } = input;
  const today = londonDay(input.now);
  try {
    return await db.transaction(async (tx) => {
      const [account] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, accountId))
        .for('update');
      if (account === undefined) throw notFound();
      if (account.connectionId !== null) {
        throw new Refusal(409, 'account_connected', 'A connection already updates this account.');
      }
      // A file and a connection give the same order another ref, so it would count twice.
      if (await hasDataFrom(tx, accountId, 'connection')) {
        throw new Refusal(
          409,
          'account_connected',
          'A connection filled this account. Import the files into a new account, then delete this one.',
        );
      }
      const files = input.files.map((file) => readImportFile(file, account.institution));
      const report = await store(tx, accountId, account.currency, files, today);
      if (preview) throw new PreviewDone(report);
      return report;
    });
  } catch (error) {
    if (error instanceof PreviewDone) return error.report;
    if (error instanceof FileProblem) throw new Refusal(422, 'file_problem', error.message);
    throw error;
  }
}

async function store(
  tx: Transaction,
  accountId: string,
  currency: string,
  files: readonly ReadFile[],
  today: string,
): Promise<ImportReport> {
  for (const file of files) {
    if (file.data.currency !== currency) {
      throw new FileProblem(
        `${file.name}: it is in ${file.data.currency}, the account in ${currency}.`,
      );
    }
    if ((daysOf(file).to ?? '') > today) {
      throw new FileProblem(`${file.name}: it has a date in the future.`);
    }
  }
  const storedOrders = refsOf(
    await tx.select({ ref: orders.ref }).from(orders).where(eq(orders.accountId, accountId)),
  );
  const storedFlows = await tx
    .select({
      ref: cashFlows.ref,
      kind: cashFlows.kind,
      date: cashFlows.date,
      amount: cashFlows.amountMinor,
      source: cashFlows.source,
    })
    .from(cashFlows)
    .where(eq(cashFlows.accountId, accountId));

  // Two files may hold the same rows: the ref tells.
  const flows = [
    ...new Map(files.flatMap((f) => f.data.cashFlows ?? []).map((f) => [f.ref, f])).values(),
  ];
  const kept = withoutTyped(
    flows,
    storedFlows.filter((f) => f.source === 'manual'),
  );
  const keptRefs = refsOf(kept);
  for (const { data, reader } of files) {
    const mine: AccountData = {
      ...data,
      cashFlows: (data.cashFlows ?? []).filter((f) => keptRefs.has(f.ref)),
    };
    await recordAccountData(tx, { accountId, provider: reader.provider, source: 'file' }, mine);
  }
  await revalue(tx, accountId, today);

  const positions = noPositions();
  const ledger = await ledgerOf(tx, accountId);
  advance(positions, ledger, 0, today);
  const names = await namesOf(tx, [...positions.held.keys(), ...positions.incomplete]);
  return {
    files: files.map((file) => ({
      name: file.name,
      kind: file.reader.kind,
      ...daysOf(file),
      skipped: file.skipped,
    })),
    orders: countNew(refsOf(files.flatMap((f) => f.data.orders ?? [])), storedOrders),
    cashFlows: {
      ...countNew(keptRefs, refsOf(storedFlows)),
      typed: flows.length - kept.length,
    },
    holdings: [...positions.held]
      .filter(([id]) => !positions.incomplete.has(id))
      .map(([id, p]) => ({ name: names.get(id) ?? '', quantity: scaledToDecimal(p.quantity) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    incomplete: [...positions.incomplete].map((id) => names.get(id) ?? '').sort(),
  };
}

async function namesOf(tx: Transaction, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: instruments.id, name: instruments.name })
    .from(instruments)
    .where(inArray(instruments.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

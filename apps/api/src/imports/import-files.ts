import {
  filesAreEnough,
  institutionName,
  londonDay,
  scaledToDecimal,
  type ImportName,
  type ImportReport,
} from '@finance/core';
import { eq, inArray } from 'drizzle-orm';
import type { Database, Transaction } from '../db/client';
import { readGap } from '../db/gaps';
import { hasDataFrom, recordAccountData } from '../db/record';
import { accounts, cashFlows, instruments, orders, shareMoves } from '../db/schema/index';
import { notFound, Refusal } from '../http/errors';
import { advance, noPositions } from '../ledger/positions';
import { ledgerOf, revalue } from '../ledger/revalue';
import {
  ConnectorError,
  FileProblem,
  type AccountData,
  type ProviderCashFlow,
} from '../providers/types';
import { POUNDS } from '../providers/numbers';
import { dropDoubles } from './doubles';
import { allInPounds } from './in-pounds';
import { joinNames } from './names';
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
 * Stores what the files say about one account, all of them or none. Files may overlap and may be
 * imported again: only what is new is added. An account kept from files gets its holdings and
 * values from them; one that a connection reads gets only what the connection did not give. With
 * `preview` nothing is kept, and the report says what an import would do.
 */
export async function importFiles(
  db: Database,
  input: {
    accountId: string;
    files: readonly ImportFile[];
    now: Date;
    preview: boolean;
    /** What the person says that names in the files stand for. */
    names: readonly ImportName[];
    isReading: (connectionId: string) => boolean;
    fetch: typeof fetch;
  },
): Promise<ImportReport> {
  const { accountId, preview } = input;
  const today = londonDay(input.now);
  const finish = (report: ImportReport) => {
    if (preview) throw new PreviewDone(report);
    return report;
  };
  try {
    const [target] = await db.select().from(accounts).where(eq(accounts.id, accountId));
    if (target === undefined) throw notFound();
    const read = input.files.map((file) => readImportFile(file, target.institution));
    const files = target.currency === POUNDS ? await allInPounds(read, today, input.fetch) : read;
    checkFiles(files, target.currency, today);
    return await db.transaction(async (tx) => {
      const [account] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, accountId))
        .for('update');
      if (account === undefined) throw notFound();
      const fills =
        account.connectionId !== null || (await hasDataFrom(tx, accountId, 'connection'));
      if (!fills && !filesAreEnough(account.institution)) {
        const name = institutionName(account.institution);
        throw new FileProblem(
          `Connect ${name} first. Its files only fill in what the connection leaves out.`,
        );
      }
      const report = fills
        ? await fillIn(tx, accountId, files, input.names)
        : await store(tx, accountId, files, today);
      const gap = await readGap(tx, accountId, input.isReading);
      return finish({ ...report, gap });
    });
  } catch (error) {
    if (error instanceof PreviewDone) return error.report;
    if (error instanceof ConnectorError) {
      throw new Refusal(
        503,
        'prices_unavailable',
        'The file is in dollars, and the exchange rates cannot be read now. Try again later.',
      );
    }
    if (error instanceof FileProblem) throw new Refusal(422, 'file_problem', error.message);
    throw error;
  }
}

function checkFiles(files: readonly ReadFile[], currency: string, today: string): void {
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
}

type Report = Omit<ImportReport, 'gap'>;

/** Stores the rows of the files, less the payments that were typed in by hand. */
async function record(
  tx: Transaction,
  accountId: string,
  files: readonly ReadFile[],
): Promise<Pick<Report, 'files' | 'cashFlows'>> {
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
  return {
    files: files.map((file) => ({
      name: file.name,
      kind: file.reader.kind,
      ...daysOf(file),
      skipped: file.skipped,
    })),
    cashFlows: {
      ...countNew(keptRefs, refsOf(storedFlows)),
      typed: flows.length - kept.length,
    },
  };
}

/** Orders, and the units that moved without one. */
const unitRefs = (files: readonly ReadFile[]) =>
  refsOf(files.flatMap((f) => [...(f.data.orders ?? []), ...(f.data.shareMoves ?? [])]));

/** The refs that are stored, for `countNew`. */
const storedRefs = async (
  tx: Transaction,
  table: typeof orders | typeof shareMoves | typeof cashFlows,
  accountId: string,
) => refsOf(await tx.select({ ref: table.ref }).from(table).where(eq(table.accountId, accountId)));

const storedUnitRefs = async (tx: Transaction, accountId: string) =>
  new Set([
    ...(await storedRefs(tx, orders, accountId)),
    ...(await storedRefs(tx, shareMoves, accountId)),
  ]);

async function store(
  tx: Transaction,
  accountId: string,
  files: readonly ReadFile[],
  today: string,
): Promise<Report> {
  const before = await storedRefs(tx, orders, accountId);
  const recorded = await record(tx, accountId, files);
  await revalue(tx, accountId, today);

  const positions = noPositions();
  const ledger = await ledgerOf(tx, accountId);
  advance(positions, ledger, 0, today);
  const names = await namesOf(tx, [...positions.held.keys(), ...positions.incomplete]);
  return {
    ...recorded,
    orders: countNew(refsOf(files.flatMap((f) => f.data.orders ?? [])), before),
    holdings: [...positions.held]
      .filter(([id]) => !positions.incomplete.has(id))
      .map(([id, p]) => ({ name: names.get(id) ?? '', quantity: scaledToDecimal(p.quantity) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    incomplete: [...positions.incomplete].map((id) => names.get(id) ?? '').sort(),
    names: [],
    known: [],
  };
}

/** A merger in a file, as units that moved. A connection says what is held and in cash. */
function besideConnection(file: ReadFile): ReadFile {
  const { orders: made = [], shareMoves: moved = [], ...data } = file.data;
  return {
    ...file,
    data: {
      ...data,
      cashBalances: [],
      orders: made.filter((o) => o.swap !== true),
      shareMoves: [
        ...moved,
        ...made
          .filter((o) => o.swap === true)
          .map(({ ref, instrument, executedAt, side, quantity }) => ({
            ref,
            instrument,
            kind: 'swap' as const,
            date: londonDay(executedAt),
            quantity: side === 'buy' ? quantity : `-${quantity}`,
          })),
      ],
    },
  };
}

/** Adds what the files have and the connection of the account does not. */
async function fillIn(
  tx: Transaction,
  accountId: string,
  files: readonly ReadFile[],
  chosen: readonly ImportName[],
): Promise<Report> {
  const unitsBefore = await storedUnitRefs(tx, accountId);
  const flowsBefore = await storedRefs(tx, cashFlows, accountId);
  const recorded = await record(tx, accountId, files.map(besideConnection));
  const joined = await joinNames(tx, accountId, chosen);
  await dropDoubles(tx, accountId);

  /** What stayed is new. The rest was here, from the connection or an earlier file. */
  const count = (all: ReadonlySet<string>, before: ReadonlySet<string>, now: Set<string>) => {
    const added = [...all].filter((ref) => now.has(ref) && !before.has(ref)).length;
    return { added, known: all.size - added };
  };
  const flowRefs = refsOf(files.flatMap((f) => f.data.cashFlows ?? []));
  const { typed } = recorded.cashFlows;
  const flows = count(flowRefs, flowsBefore, await storedRefs(tx, cashFlows, accountId));
  return {
    ...recorded,
    ...joined,
    orders: count(unitRefs(files), unitsBefore, await storedUnitRefs(tx, accountId)),
    cashFlows: { added: flows.added, known: flows.known - typed, typed },
    holdings: [],
    incomplete: [],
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

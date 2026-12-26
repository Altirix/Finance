import {
  ImportName,
  JoinInstruments,
  londonDay,
  MAX_IMPORT_FILES,
  PriceListing,
} from '@finance/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { notFound, Refusal } from '../http/errors';
import { readBody, readParam } from '../http/request';
import { importFiles } from '../imports/import-files';
import type { ImportFile } from '../imports/read-file';
import { fileAccountIds, revalue } from '../ledger/revalue';
import { chooseListing, joinInstruments, readAccountPrices } from '../prices/listings';
import { PriceError } from '../prices/source';
import { updatePast, updatePrices } from '../prices/update';
import { safeErrorLabel } from '../security/safe-error';

const Id = z.uuid();
const ImportNames = z.array(ImportName).max(1000);

async function readForm(c: Context): Promise<{ files: ImportFile[]; names: ImportName[] }> {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new Refusal(400, 'invalid_request', 'The body must be a form with files.');
  }
  return { files: await readFiles(form.getAll('file')), names: readNames(form.get('names')) };
}

/** What the names in the files stand for, as JSON beside the files. */
function readNames(text: unknown): ImportName[] {
  if (text === null) return [];
  try {
    return ImportNames.parse(JSON.parse(String(text)));
  } catch {
    throw new Refusal(400, 'invalid_request', 'Check: names');
  }
}

async function readFiles(entries: readonly unknown[]): Promise<ImportFile[]> {
  const files = entries.filter((e) => e instanceof File);
  if (files.length === 0 || files.length !== entries.length || files.length > MAX_IMPORT_FILES) {
    throw new Refusal(400, 'invalid_request', `Send 1 to ${MAX_IMPORT_FILES} files.`);
  }
  return Promise.all(
    files.map(async (file) => ({
      name: file.name.slice(0, 100),
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}

/** Files of an account, and where the prices of what they brought in come from. */
export function importRoutes(deps: AppDeps) {
  const { db, now, prices } = deps;

  /** The import or choice is stored by now, so a problem with prices must not fail the request. */
  const refresh = () =>
    updatePrices(deps)
      .then(() => updatePast(deps))
      .catch((error: unknown) =>
        deps.log('error', `price update failed: ${safeErrorLabel(error)}`),
      );

  const revalueAll = async () => {
    for (const id of await fileAccountIds(db)) await revalue(db, id, londonDay(now()));
  };

  return new Hono()
    .post('/accounts/:id/import', async (c) => {
      const accountId = readParam(c, 'id', Id);
      const preview = c.req.query('preview') === '1';
      const form = await readForm(c);
      const { isReading } = deps.connections;
      const report = await importFiles(db, {
        ...form,
        accountId,
        now: now(),
        preview,
        isReading,
        fetch: deps.fetch,
      });
      if (!preview) {
        // A name that was joined can be in other accounts too.
        if (report.names.some((n) => n.into !== null)) await revalueAll();
        await refresh();
      }
      return c.json(report);
    })
    .get('/accounts/:id/prices', async (c) => {
      const answer = await readAccountPrices(db, readParam(c, 'id', Id), prices !== null);
      if (answer === null) throw notFound();
      return c.json(answer);
    })
    .get('/listings', async (c) => {
      const query = z.string().trim().min(2).max(100).safeParse(c.req.query('q'));
      if (!query.success) throw new Refusal(400, 'invalid_request', 'Check: q');
      if (prices === null) throw unavailable('The server has no key for the price service.');
      try {
        return c.json({ listings: await prices.search(query.data) });
      } catch (error) {
        if (error instanceof PriceError) throw unavailable(PROBLEM_TEXT[error.problem]);
        throw error;
      }
    })
    .put('/instruments/:id/listing', async (c) => {
      const chosen = await chooseListing(
        db,
        readParam(c, 'id', Id),
        await readBody(c, PriceListing),
      );
      if (chosen === null) throw notFound();
      await revalueAll();
      await refresh();
      return c.json(chosen);
    })
    .post('/instruments/:id/join', async (c) => {
      const { into } = await readBody(c, JoinInstruments);
      if (!(await joinInstruments(db, readParam(c, 'id', Id), into))) throw notFound();
      await revalueAll();
      await refresh();
      return c.body(null, 204);
    });
}

const PROBLEM_TEXT = {
  key_refused: 'The price service refused the key. Check it on the server.',
  limit_reached: 'The price service allows no more requests today. Try again tomorrow.',
  unreachable: 'The price service cannot be reached. Try again later.',
  unexpected: 'The price service gave an answer the app cannot read.',
};

const unavailable = (message: string) => new Refusal(503, 'prices_unavailable', message);

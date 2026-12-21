import {
  AccountChange,
  NewAccount,
  ValueChange,
  type AccountDetail,
  type DailyValue,
  type ErrorCode,
  type Holding,
  type ImportReport,
  type AccountPrices,
  type PriceListing,
} from '@finance/core';
import { vi } from 'vitest';

export const PASSWORD = 'sample-password';

interface Stored {
  account: Omit<AccountDetail['account'], 'latest'>;
  values: DailyValue[];
  holdings: Holding[];
  prices: AccountPrices;
}

const problem = (status: number, code: ErrorCode, message: string = code) =>
  Response.json({ error: { code, message } }, { status });
const done = () => new Response(null, { status: 204 });

/** Stands in for the API in memory. The screens reach it through `fetch`, as they do the real one. */
export function installFakeApi(options: { signedIn?: boolean; ready?: boolean } = {}) {
  const state = {
    signedIn: options.signedIn ?? true,
    ready: options.ready ?? true,
    /** True: every request fails before it is answered. */
    offline: false,
    accounts: new Map<string, Stored>(),
    /** The answer to an import, or its refusal. */
    report: null as ImportReport | string | null,
    imported: [] as string[][],
    listings: [] as PriceListing[],
    /** What a chosen listing turns out to be the same as. */
    same: null as { instrumentId: string; name: string } | null,
    chosen: [] as { instrumentId: string; code: string }[],
    joined: [] as string[],
  };

  const detail = ({ account, values, holdings }: Stored): AccountDetail => {
    const newestFirst = [...values].sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      account: { ...account, latest: newestFirst[0] ?? null },
      values: newestFirst,
      holdings,
    };
  };

  function add(input: NewAccount, holdings: Holding[] = []): string {
    const { value, ...fields } = NewAccount.parse(input);
    const id = crypto.randomUUID();
    state.accounts.set(id, {
      account: { id, ...fields },
      values: [{ ...value, source: 'manual' }],
      holdings,
      prices: { ready: true, items: [] },
    });
    return id;
  }

  function answer(method: string, path: string, body: unknown): Response {
    const route = `${method} ${path.replace(/^\/v1/, '')}`;
    if (route === 'GET /session') {
      return Response.json({ signedIn: state.signedIn, ready: state.ready });
    }
    if (route === 'POST /session') {
      if ((body as { password: string }).password !== PASSWORD)
        return problem(401, 'wrong_password');
      state.signedIn = true;
      return done();
    }
    if (!state.signedIn) return problem(401, 'signed_out');
    if (route === 'DELETE /session') {
      state.signedIn = false;
      return done();
    }
    if (route === 'GET /accounts') {
      return Response.json({
        accounts: [...state.accounts.values()].map((a) => detail(a).account),
      });
    }
    if (route === 'POST /accounts') {
      return Response.json({ id: add(NewAccount.parse(body)) }, { status: 201 });
    }
    const upload = /^POST \/accounts\/[^/]+\/import(\?preview=1)?$/.exec(route);
    if (upload !== null && body instanceof FormData) {
      if (typeof state.report === 'string') return problem(422, 'file_problem', state.report);
      const names = body.getAll('file').map((file) => (file as File).name);
      if (upload[1] === undefined) state.imported.push(names);
      return Response.json(state.report);
    }
    if (route.startsWith('GET /listings?q=')) return Response.json({ listings: state.listings });
    const instrument = /^(PUT|POST) \/instruments\/([^/]+)\/(listing|join)$/.exec(route);
    if (instrument !== null) {
      const instrumentId = instrument[2] ?? '';
      if (instrument[3] === 'join') {
        state.joined.push(instrumentId, (body as { into: string }).into);
        return done();
      }
      state.chosen.push({ instrumentId, code: (body as PriceListing).code });
      return Response.json({ same: state.same });
    }
    const pricesOf = /^GET \/accounts\/([^/]+)\/prices$/.exec(route)?.[1];
    if (pricesOf !== undefined) {
      const account = state.accounts.get(pricesOf);
      return account === undefined ? problem(404, 'not_found') : Response.json(account.prices);
    }
    const match = /^\w+ \/accounts\/([^/]+)(?:\/values\/(.+))?$/.exec(route);
    const id = match?.[1] ?? '';
    const day = match?.[2];
    const stored = state.accounts.get(id);
    if (stored === undefined) return problem(404, 'not_found');
    if (day !== undefined) {
      stored.values = stored.values.filter((v) => v.date !== day);
      if (method === 'PUT') {
        stored.values.push({ date: day, ...ValueChange.parse(body), source: 'manual' });
      }
      return done();
    }
    if (method === 'GET') return Response.json(detail(stored));
    if (method === 'DELETE') state.accounts.delete(id);
    else Object.assign(stored.account, AccountChange.parse(body));
    return done();
  }

  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
    if (state.offline) return Promise.reject(new TypeError('Failed to fetch'));
    const body: unknown =
      typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body ?? undefined);
    return Promise.resolve(answer(init?.method ?? 'GET', path, body));
  });
  return { state, add };
}

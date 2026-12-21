import {
  AccountChange,
  accountHistory,
  growthOf,
  NewAccount,
  tracksGrowth,
  ValueChange,
  type AccountDetail,
  type DailyValue,
  type ErrorCode,
  type FlowOnDay,
  type GainsAnswer,
  type Growth,
  type Holding,
  type InstrumentDetail,
} from '@finance/core';
import { vi } from 'vitest';

export const PASSWORD = 'sample-password';

interface Stored {
  account: Omit<AccountDetail['account'], 'latest'>;
  values: DailyValue[];
  holdings: Holding[];
  flows: FlowOnDay[];
}

const problem = (status: number, code: ErrorCode) =>
  Response.json({ error: { code, message: code } }, { status });
const done = () => new Response(null, { status: 204 });

/** Stands in for the API in memory. The screens reach it through `fetch`, as they do the real one. */
export function installFakeApi(options: { signedIn?: boolean; ready?: boolean } = {}) {
  const state = {
    signedIn: options.signedIn ?? true,
    ready: options.ready ?? true,
    /** True: every request fails before it is answered. */
    offline: false,
    accounts: new Map<string, Stored>(),
    instruments: new Map<string, InstrumentDetail>(),
    gains: { holdings: [], otherDividends: [] } as GainsAnswer,
  };

  const detail = ({ account, values, holdings }: Stored): AccountDetail => {
    const newestFirst = [...values].sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      account: { ...account, latest: newestFirst[0] ?? null },
      values: newestFirst,
      holdings,
    };
  };

  const growth = (stored: readonly Stored[], from: string | null): Growth | null =>
    growthOf(
      stored
        .filter((s) => tracksGrowth(s.account.type))
        .flatMap(
          (s) =>
            accountHistory(
              s.values.map((v) => ({ date: v.date, value: v.amount })),
              s.flows,
            ) ?? [],
        ),
      from,
    );

  function add(input: NewAccount, holdings: Holding[] = [], flows: FlowOnDay[] = []): string {
    const { value, ...fields } = NewAccount.parse(input);
    const id = crypto.randomUUID();
    state.accounts.set(id, {
      account: { id, ...fields },
      values: [{ ...value, source: 'manual' }],
      holdings,
      flows,
    });
    return id;
  }

  function answer(method: string, path: string, body: unknown): Response {
    const url = new URL(path, 'https://finance.example.org');
    const route = `${method} ${url.pathname.replace(/^\/v1/, '')}`;
    const from = url.searchParams.get('from');
    const all = [...state.accounts.values()];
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
    if (route === 'GET /growth') {
      return Response.json({
        growth: growth(all, from),
        accounts: all.flatMap((s) => {
          const own = growth([s], from);
          return own === null ? [] : [{ id: s.account.id, summary: own.summary }];
        }),
      });
    }
    if (route === 'GET /gains') return Response.json(state.gains);
    if (route === 'GET /holdings') {
      return Response.json({
        positions: all.flatMap(({ account, holdings }) =>
          holdings.map((h) => ({
            ...h,
            accountId: account.id,
            accountName: account.name,
            currency: account.currency,
          })),
        ),
      });
    }
    const instrument = state.instruments.get(/^GET \/holdings\/(.+)$/.exec(route)?.[1] ?? '');
    if (instrument !== undefined) return Response.json(instrument);
    const grown = state.accounts.get(/^GET \/accounts\/(.+)\/growth$/.exec(route)?.[1] ?? '');
    if (grown !== undefined) return Response.json({ growth: growth([grown], from) });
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
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return Promise.resolve(answer(init?.method ?? 'GET', path, body));
  });
  return { state, add };
}

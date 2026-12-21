import {
  AccountChange,
  NewAccount,
  ValueChange,
  type AccountDetail,
  type DailyValue,
  type ErrorCode,
  type Holding,
} from '@finance/core';
import { vi } from 'vitest';

export const PASSWORD = 'sample-password';

interface Stored {
  account: Omit<AccountDetail['account'], 'latest'>;
  values: DailyValue[];
  holdings: Holding[];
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

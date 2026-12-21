import {
  AccountChange,
  NewAccount,
  NewConnection,
  NewCredentials,
  ValueChange,
  type AccountDetail,
  type Connection,
  type ConnectorInfo,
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

const KEYS = [
  { key: 'key', label: 'API key', secret: false },
  { key: 'secret', label: 'Secret key', secret: true },
];
export const CONNECTORS: ConnectorInfo[] = [
  {
    id: 'trading212',
    name: 'Trading 212',
    usualType: 'isa_stocks',
    credentials: KEYS,
    steps: ['Make a made-up key.'],
  },
  { id: 'kraken', name: 'Kraken', usualType: 'crypto', credentials: KEYS, steps: ['Make one.'] },
];

/** Stands in for the API in memory. The screens reach it through `fetch`, as they do the real one. */
export function installFakeApi(options: { signedIn?: boolean; ready?: boolean } = {}) {
  const state = {
    signedIn: options.signedIn ?? true,
    ready: options.ready ?? true,
    /** True: every request fails before it is answered. */
    offline: false,
    accounts: new Map<string, Stored>(),
    connectionsReady: true,
    connections: [] as Connection[],
    /** What the last form sent, keys included. */
    connected: null as NewConnection | null,
    /** The next key is refused with this problem. */
    keyProblem: null as ErrorCode | null,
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

  function answerConnections(route: string, body: unknown): Response {
    if (route === 'GET /connections') {
      const { connectionsReady: ready, connections } = state;
      return Response.json({ ready, connectors: CONNECTORS, connections });
    }
    const id = /connections\/([^/]+)/.exec(route)?.[1];
    if (route.startsWith('DELETE ')) {
      state.connections = state.connections.filter((c) => c.id !== id);
      return done();
    }
    if (route.endsWith('/read')) {
      state.connections = state.connections.map((c) => (c.id === id ? { ...c, reading: true } : c));
      return done();
    }
    if (state.keyProblem !== null) return problem(422, state.keyProblem);
    if (route.startsWith('PUT ')) {
      NewCredentials.parse(body);
      state.connections = state.connections.map((c) => ({ ...c, problem: null }));
      return done();
    }
    const input = NewConnection.parse(body);
    state.connected = input;
    const made: Connection = {
      id: crypto.randomUUID(),
      connector: input.connector,
      name: input.name,
      accounts: [],
      lastReadAt: '2026-01-05T23:30:00.000Z',
      problem: null,
      reading: false,
    };
    state.connections.push(made);
    return Response.json({ id: made.id }, { status: 201 });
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
    if (route.includes(' /connections')) return answerConnections(route, body);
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

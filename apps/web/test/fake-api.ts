import {
  AccountChange,
  NewAccount,
  NewPayments,
  NewTransfer,
  NewValues,
  PaymentChange,
  summarizeAllowances,
  summarizeInterest,
  TaxBandChange,
  TaxYearChange,
  taxYearOf,
  ValueChange,
  type AllowanceAnswer,
  type AccountDetail,
  type DailyValue,
  type ErrorCode,
  type Holding,
  type Payment,
  type TaxBand,
} from '@finance/core';
import { vi } from 'vitest';
import { today } from '../src/components/dates';

export const PASSWORD = 'sample-password';

interface Stored {
  account: Omit<AccountDetail['account'], 'latest'>;
  values: DailyValue[];
  holdings: Holding[];
  payments: Payment[];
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
    taxYears: new Map<number, TaxYearChange>(),
    taxBands: new Map<number, TaxBand | null>(),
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
      account: { id, flexible: false, ...fields },
      values: [{ ...value, source: 'manual' }],
      holdings,
      payments: [],
    });
    return id;
  }

  /** The newest first, as the API gives them. */
  function pay(id: string, payment: Partial<Payment>): void {
    const stored = state.accounts.get(id);
    if (stored === undefined) throw new Error('No such account');
    stored.payments.push({
      id: crypto.randomUUID(),
      kind: 'contribution',
      date: today(),
      amount: 1,
      note: null,
      source: 'manual',
      removable: true,
      counterpart: null,
      ...payment,
    });
    stored.payments.sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  function allowances(year: number): AllowanceAnswer {
    const current = taxYearOf(today());
    const accounts = [...state.accounts.values()];
    return {
      years: [0, 1, 2, 3].map((back) => current - back),
      facts: state.taxYears.get(year) ?? {
        pensionLimit: 'standard',
        taperedLimit: null,
        pensionTotal: null,
      },
      summary: summarizeAllowances(
        year,
        accounts.map((a) => a.account),
        accounts.flatMap((a) =>
          a.payments.map((p) => ({
            ...p,
            accountId: a.account.id,
            counterpartAccountId: p.counterpart?.accountId ?? null,
          })),
        ),
        state.taxYears,
      ),
      interest: summarizeInterest(
        year,
        accounts.map((a) => a.account),
        accounts.flatMap((a) => a.payments.map((p) => ({ ...p, accountId: a.account.id }))),
        state.taxBands.get(year) ?? null,
      ),
    };
  }

  function transfer({ from, to, amount, note, emptied }: NewTransfer): Response {
    const nameOf = (id: string) => state.accounts.get(id)?.account.name ?? '';
    const counterpart = (side: NewTransfer['from']) =>
      side === null ? null : { accountId: side.accountId, name: nameOf(side.accountId) };
    if (from !== null) {
      const { accountId, date } = from;
      pay(accountId, {
        kind: 'transfer_out',
        date,
        amount: -amount,
        note,
        counterpart: counterpart(to),
      });
      if (emptied)
        state.accounts.get(accountId)?.values.push({ date, amount: 0, source: 'manual' });
    }
    if (to !== null) {
      const { accountId, date } = to;
      pay(accountId, { kind: 'transfer_in', date, amount, note, counterpart: counterpart(from) });
    }
    return done();
  }

  function payments(method: string, stored: Stored, paymentId: string, body: unknown): Response {
    const { id } = stored.account;
    if (method === 'GET') return Response.json({ payments: stored.payments });
    if (method === 'POST') {
      const { date, payments } = NewPayments.parse(body);
      for (const p of payments) pay(id, { ...p, date });
      return done();
    }
    stored.payments = stored.payments.filter((p) => p.id !== paymentId);
    if (method === 'PUT') pay(id, { id: paymentId, ...PaymentChange.parse(body) });
    return done();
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
    if (route === 'POST /accounts/values') {
      const { date, values } = NewValues.parse(body);
      for (const { accountId, amount } of values) {
        state.accounts.get(accountId)?.values.push({ date, amount, source: 'manual' });
      }
      return done();
    }
    if (route === 'POST /transfers') return transfer(NewTransfer.parse(body));
    const taxBand = /^PUT \/allowances\/(\d+)\/tax-band$/.exec(route);
    if (taxBand !== null) {
      state.taxBands.set(Number(taxBand[1]), TaxBandChange.parse(body).band);
      return done();
    }
    const taxYear = /^(\w+) \/allowances(?:\/(\d+))?$/.exec(route);
    if (taxYear !== null) {
      const year = Number(taxYear[2] ?? taxYearOf(today()));
      if (taxYear[1] === 'GET') return Response.json(allowances(year));
      state.taxYears.set(year, TaxYearChange.parse(body));
      return done();
    }
    const paid = /^\w+ \/accounts\/([^/]+)\/payments(?:\/(.+))?$/.exec(route);
    if (paid !== null) {
      const stored = state.accounts.get(paid[1] ?? '');
      if (stored === undefined) return problem(404, 'not_found');
      return payments(method, stored, paid[2] ?? '', body);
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
  return { state, add, pay };
}

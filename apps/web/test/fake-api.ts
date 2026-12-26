import {
  AccountChange,
  AccountFeeChange,
  accountHistory,
  BenchmarkChange,
  BillInput,
  CategoryRuleInput,
  compareWithIndex,
  findRegular,
  growthOf,
  lastPaid,
  netWorthOf,
  NewAccount,
  NewConnection,
  NewCredentials,
  NewSignIn,
  SignInReturn,
  tracksGrowth,
  NewPayments,
  NewTransfer,
  NewValues,
  SignInStart,
  paidHistory,
  PaymentCategoryChange,
  PaymentChange,
  sortPayments,
  summarizeSpending,
  upcomingBills,
  summarizeAllowances,
  summarizeCapitalGains,
  summarizeDividends,
  summarizeInterest,
  summarizeTaxReturn,
  EarlierLossesChange,
  ForecastInput,
  GoalChange,
  goalProgress,
  StandInChange,
  FundChargeChange,
  MixTargetChange,
  SaverInput,
  SaverMoneyInput,
  TaxBandChange,
  TaxYearChange,
  taxYearOf,
  ValueChange,
  type AllowanceAnswer,
  type AccountDetail,
  type OverlapAnswer,
  type MixAnswer,
  type MixTarget,
  type BankPayment,
  type BenchmarkAnswer,
  type Bill,
  type BillsAnswer,
  type CategoryRuleList,
  type SpendingAnswer,
  type IndexPrice,
  type Connection,
  type ConnectorInfo,
  type DailyValue,
  type ErrorCode,
  type GainsAnswer,
  type GoalInput,
  type Growth,
  type HistoryGap,
  ImportName,
  type Holding,
  type ImportReport,
  type AccountPrices,
  type PriceListing,
  type InstrumentDetail,
  type PaidHistory,
  type PastValues,
  type Payment,
  type Reminder,
  type DividendFlow,
  type SalesOfHolding,
  type SaversAnswer,
  type TaxBand,
} from '@finance/core';
import { vi } from 'vitest';
import { today } from '../src/components/dates';

/** Where signing in goes on. */
export const SSO_PAGE = 'https://sso.example.org/authorize';

interface Stored {
  account: Omit<AccountDetail['account'], 'latest'>;
  values: DailyValue[];
  holdings: Holding[];
  prices: AccountPrices;
  payments: Payment[];
  gap: HistoryGap | null;
}

const problem = (status: number, code: ErrorCode, message: string = code) =>
  Response.json({ error: { code, message } }, { status });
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
    reads: ['trading212'],
    manyAccounts: false,
    keyPerAccount: true,
    keyless: false,
    untested: false,
    signIn: false,
    credentials: KEYS,
    steps: ['Make a made-up key at keys.example.org.'],
  },
  {
    id: 'kraken',
    name: 'Kraken',
    usualType: 'crypto',
    reads: ['kraken'],
    manyAccounts: false,
    keyPerAccount: false,
    keyless: false,
    untested: false,
    signIn: false,
    credentials: KEYS,
    steps: ['Make one.'],
  },
  {
    id: 'snaptrade',
    name: 'Two brokers',
    usualType: 'general',
    reads: ['ajbell', 'robinhood'],
    manyAccounts: true,
    keyPerAccount: false,
    keyless: false,
    untested: true,
    signIn: false,
    credentials: KEYS,
    steps: ['Make one.'],
  },
  {
    id: 'monzo',
    name: 'Sign-in bank',
    usualType: 'current',
    reads: ['monzo'],
    manyAccounts: true,
    keyPerAccount: false,
    keyless: false,
    untested: true,
    signIn: true,
    credentials: KEYS,
    steps: ['Register an app.'],
  },
  {
    id: 'bitcoin',
    name: 'Bitcoin wallet',
    usualType: 'crypto',
    reads: ['bitcoin'],
    manyAccounts: false,
    keyPerAccount: false,
    keyless: true,
    untested: true,
    signIn: false,
    credentials: [{ key: 'addresses', label: 'Addresses', secret: false }],
    steps: ['Copy the made-up addresses.'],
  },
];

/** Stands in for the API in memory. The screens reach it through `fetch`, as they do the real one. */
export function installFakeApi(options: { signedIn?: boolean } = {}) {
  const state = {
    signedIn: options.signedIn ?? true,
    /** The path a sign-in started from. */
    signInFrom: null as string | null,
    /** True: every request fails before it is answered. */
    offline: false,
    accounts: new Map<string, Stored>(),
    /** The answer to an import, or its refusal. */
    report: null as ImportReport | string | null,
    /** What the names in the last files sent stand for. */
    names: [] as ImportName[],
    imported: [] as string[][],
    listings: [] as PriceListing[],
    /** What a chosen listing turns out to be the same as. */
    same: null as { instrumentId: string; name: string } | null,
    chosen: [] as { instrumentId: string; code: string }[],
    joined: [] as string[],
    connectionsReady: true,
    /** What the next look for new accounts finds. */
    newAccounts: 0,
    connections: [] as Connection[],
    /** What the last form sent, keys included. */
    connected: null as NewConnection | null,
    /** Each step towards a provider's sign-in page, and what the person came back with. */
    signIns: [] as NewSignIn[],
    returned: null as SignInReturn | null,
    /** The next key is refused with this problem. */
    keyProblem: null as ErrorCode | null,
    instruments: new Map<string, InstrumentDetail>(),
    gains: { holdings: [], otherDividends: [] } as GainsAnswer,
    benchmark: 'all_world' as BenchmarkAnswer['benchmark'],
    pricesReady: true,
    indexPrices: [] as IndexPrice[],
    past: [] as PastValues[],
    taxYears: new Map<number, TaxYearChange>(),
    taxBands: new Map<number, TaxBand | null>(),
    dividends: [] as DividendFlow[],
    sales: [] as SalesOfHolding[],
    earlierLosses: new Map<number, number>(),
    savers: { money: null, savers: [] } as SaversAnswer,
    bankPayments: [] as BankPayment[],
    rules: [] as CategoryRuleList['rules'],
    bills: [] as Bill[],
    overlap: null as OverlapAnswer | null,
    /** What the money is in, without the target, which is kept as it is set. */
    mix: { shares: 0, bonds: 0, cash: 0, crypto: 0 } as MixAnswer['amounts'],
    unsorted: 0,
    mixTarget: null as MixTarget | null,
    /** The lists that were picked. */
    standIns: [] as StandInChange[],
    reminders: [] as Reminder[],
    forecast: null as ForecastInput | null,
    accountFees: new Map<string, AccountFeeChange['fee']>(),
    goals: new Map<string, GoalInput>(),
    fundCharges: new Map<string, string | null>(),
    /** What each account paid in fees in the last 12 months. */
    feesPaid: new Map<string, { charged: number; dealing: number }>(),
    /** Accounts in another currency that sold something. */
    otherSellers: 0,
  };

  const detail = ({ account, values, holdings, gap }: Stored): AccountDetail => {
    const newestFirst = [...values].sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      account: { ...account, latest: newestFirst[0] ?? null },
      values: newestFirst,
      holdings,
      gap,
    };
  };

  const histories = (stored: readonly Stored[]) =>
    stored
      .filter((s) => tracksGrowth(s.account.type))
      .flatMap(
        (s) =>
          accountHistory(
            s.values.map((v) => ({ date: v.date, value: v.amount })),
            s.payments,
          ) ?? [],
      );
  const growth = (stored: readonly Stored[], from: string | null): Growth | null =>
    growthOf(histories(stored), from);

  function benchmark(from: string | null): BenchmarkAnswer {
    const all = [...state.accounts.values()];
    const compare = (stored: readonly Stored[]) =>
      compareWithIndex(histories(stored), state.indexPrices, from);
    return {
      benchmark: state.benchmark,
      ready: state.pricesReady,
      pricesFrom: state.indexPrices[0]?.date ?? null,
      total: compare(all),
      accounts: all.flatMap((s) => {
        const own = compare([s]);
        const { id, name } = s.account;
        return own === null ? [] : [{ id, name, summary: own.summary }];
      }),
    };
  }

  function add(
    input: NewAccount,
    holdings: Holding[] = [],
    payments: Partial<Payment>[] = [],
  ): string {
    const { value, ...fields } = NewAccount.parse(input);
    const id = crypto.randomUUID();
    state.accounts.set(id, {
      account: { id, flexible: false, ...fields },
      values: value === undefined ? [] : [{ ...value, source: 'manual' }],
      holdings,
      payments: [],
      gap: null,
      prices: { ready: true, items: [] },
    });
    for (const flow of payments) pay(id, flow);
    return id;
  }

  /** The newest month, or the one asked for, with the one before it. */
  function spending(asked: string | undefined): SpendingAnswer {
    const sorted = sortPayments(state.bankPayments, state.rules);
    const months = [...new Set(sorted.map((p) => p.date.slice(0, 7)))].sort().reverse();
    const month = asked ?? months[0] ?? today().slice(0, 7);
    const of = (one: string) => sorted.filter((p) => p.date.startsWith(one));
    const before = months[months.indexOf(month) + 1];
    return {
      months,
      month,
      ...summarizeSpending(of(month)),
      before:
        before === undefined ? null : { month: before, spent: summarizeSpending(of(before)).spent },
      payments: of(month).map(({ chosen: _, bankCategory: __, ...payment }) => ({
        ...payment,
        accountName: state.accounts.get(payment.accountId)?.account.name ?? '',
      })),
      notCounted: 0,
    };
  }

  function answerSpending(method: string, route: string, body: unknown): Response {
    if (route === 'GET /spending/rules') return Response.json({ rules: state.rules });
    if (route === 'POST /spending/rules') {
      const rule = CategoryRuleInput.parse(body);
      const others = state.rules.filter((r) => r.text.toLowerCase() !== rule.text.toLowerCase());
      state.rules = [...others, { id: crypto.randomUUID(), ...rule }];
      return done();
    }
    const id = route.split('/').at(-1);
    if (method === 'DELETE') state.rules = state.rules.filter((r) => r.id !== id);
    if (method === 'PUT') {
      const { category } = PaymentCategoryChange.parse(body);
      state.bankPayments = state.bankPayments.map((p) =>
        p.id === id ? { ...p, chosen: category } : p,
      );
    }
    if (method !== 'GET') return done();
    return Response.json(spending(/\/spending\/(.+)$/.exec(route)?.[1]));
  }

  function answerBills(method: string, route: string, body: unknown): Response {
    const { bills, bankPayments } = state;
    if (method === 'GET') {
      const answer: BillsAnswer = {
        accounts: [...state.accounts.values()]
          .filter((s) => bills.some((b) => b.accountId === s.account.id))
          .map((stored) => {
            const { id, name, currency } = stored.account;
            const balance = detail(stored).account.latest;
            const own = bills.filter((b) => b.accountId === id);
            const paid = bankPayments.filter((p) => p.accountId === id);
            const upcoming = upcomingBills(own, paid, balance, today());
            return { id, name, currency, balance, upcoming };
          }),
        bills: bills.map((bill) => ({ ...bill, last: lastPaid(bill, bankPayments) })),
        found: findRegular(bankPayments, bills, today()),
      };
      return Response.json(answer);
    }
    const id = /\/bills\/(.+)$/.exec(route)?.[1] ?? crypto.randomUUID();
    const others = bills.filter((b) => b.id !== id);
    state.bills = method === 'DELETE' ? others : [...others, { id, ...BillInput.parse(body) }];
    return done();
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
    if (route.endsWith('/accounts')) {
      const added = state.newAccounts;
      state.newAccounts = 0;
      return Response.json({ added });
    }
    if (route.endsWith('/read')) {
      state.connections = state.connections.map((c) => (c.id === id ? { ...c, reading: true } : c));
      return done();
    }
    if (state.keyProblem !== null) return problem(422, state.keyProblem);
    if (route.endsWith('/sign-in')) {
      if (id === 'sign-in') state.signIns.push(NewSignIn.parse(body));
      const first = id === 'sign-in' && state.signIns.at(-1)?.choice === null;
      return Response.json(
        first ? { choices: ['Bank A', 'Bank B'] } : { url: 'https://bank.example.org/sign-in' },
      );
    }
    if (route.endsWith('/signed-in')) {
      state.returned = SignInReturn.parse(body);
      return Response.json({ id: state.connections[0]?.id }, { status: 201 });
    }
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
    const stored = [...state.accounts.values()];
    const accounts = stored.map((a) => a.account);
    const flows = stored.flatMap((a) =>
      a.payments.map((p) => ({
        ...p,
        accountId: a.account.id,
        counterpartAccountId: p.counterpart?.accountId ?? null,
      })),
    );
    const band = state.taxBands.get(year) ?? null;
    const gains = summarizeCapitalGains(year, state.sales, state.earlierLosses, band);
    return {
      years: [0, 1, 2, 3].map((back) => current - back),
      facts: state.taxYears.get(year) ?? {
        pensionLimit: 'standard',
        taperedLimit: null,
        pensionTotal: null,
      },
      summary: summarizeAllowances(year, accounts, flows, state.taxYears),
      interest: summarizeInterest(year, accounts, flows, band),
      dividends: summarizeDividends(year, accounts, state.dividends, band),
      capitalGains: { ...gains, notCounted: state.otherSellers },
      taxReturn: summarizeTaxReturn(year, accounts, state.dividends, gains.sales),
    };
  }

  const paidByYear = (): PaidHistory => {
    const accounts = [...state.accounts.values()];
    return paidHistory(
      accounts.map((a) => a.account),
      accounts.flatMap((a) =>
        a.payments.flatMap(({ kind, date, amount, counterpart }) =>
          kind === 'interest'
            ? []
            : {
                kind,
                date,
                amount,
                accountId: a.account.id,
                counterpartAccountId: counterpart?.accountId ?? null,
              },
        ),
      ),
      today(),
    );
  };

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

  function answerSavers(route: string, body: unknown): Response {
    const { savers } = state;
    if (route === 'GET /savers') return Response.json(savers);
    if (route === 'PUT /savers/money') {
      savers.money = SaverMoneyInput.parse(body);
      return done();
    }
    const id = /savers\/(.+)$/.exec(route)?.[1] ?? crypto.randomUUID();
    if (route.startsWith('DELETE ')) savers.savers = savers.savers.filter((s) => s.id !== id);
    else {
      const saver = { id, ...SaverInput.parse(body) };
      const known = savers.savers.some((s) => s.id === id);
      savers.savers = known
        ? savers.savers.map((s) => (s.id === id ? saver : s))
        : [...savers.savers, saver];
    }
    return route.startsWith('POST ') ? Response.json({ id }, { status: 201 }) : done();
  }

  function answerFees(route: string, body: unknown): Response {
    const [, kind, id = ''] = /^PUT \/fees\/(\w+)\/(.+)$/.exec(route) ?? [];
    if (kind === 'accounts') state.accountFees.set(id, AccountFeeChange.parse(body).fee);
    if (kind === 'funds') state.fundCharges.set(id, FundChargeChange.parse(body).charge);
    if (kind !== undefined) return done();
    return Response.json({
      accounts: [...state.accounts.values()].map((stored) => ({
        ...detail(stored).account,
        holdings: stored.holdings.map((h) => ({
          ...h,
          charge: state.fundCharges.get(h.instrumentId) ?? null,
        })),
        fee: state.accountFees.get(stored.account.id) ?? null,
        ...(state.feesPaid.get(stored.account.id) ?? { charged: 0, dealing: 0 }),
      })),
    });
  }

  function answerGoals(route: string, body: unknown): Response {
    const id = /^PUT \/goals\/(.+)$/.exec(route)?.[1];
    if (id !== undefined) {
      const { goal } = GoalChange.parse(body);
      if (goal === null) state.goals.delete(id);
      else state.goals.set(id, goal);
      return done();
    }
    return Response.json({
      goals: [...state.goals].flatMap(([accountId, goal]) => {
        const stored = state.accounts.get(accountId);
        if (stored === undefined) return [];
        const { type, currency } = stored.account;
        const values = stored.values.map((v) => ({ date: v.date, value: v.amount }));
        const records = { values, flows: stored.payments, orders: [] };
        return { ...goal, accountId, currency, ...goalProgress(goal, type, records, today()) };
      }),
    });
  }

  function answer(method: string, path: string, body: unknown): Response {
    const url = new URL(path, 'https://finance.example.org');
    const route = `${method} ${url.pathname.replace(/^\/v1/, '')}`;
    const from = url.searchParams.get('from');
    const all = [...state.accounts.values()];
    if (route === 'GET /session') {
      return Response.json({ signedIn: state.signedIn, provider: 'Sample SSO' });
    }
    if (route === 'POST /session') {
      state.signInFrom = SignInStart.parse(body).from;
      return Response.json({ url: SSO_PAGE });
    }
    if (!state.signedIn) return problem(401, 'signed_out');
    if (route === 'GET /accounts') {
      return Response.json({
        accounts: [...state.accounts.values()].map((a) => detail(a).account),
      });
    }
    if (route === 'POST /accounts') {
      return Response.json({ id: add(NewAccount.parse(body)) }, { status: 201 });
    }
    if (/^POST \/accounts\/[^/]+\/import$/.test(route) && body instanceof FormData) {
      if (typeof state.report === 'string') return problem(422, 'file_problem', state.report);
      const names = body.getAll('file').map((file) => (file as File).name);
      state.names = ImportName.array().parse(JSON.parse(String(body.get('names'))));
      if (!url.searchParams.has('preview')) state.imported.push(names);
      return Response.json(state.report);
    }
    if (route === 'GET /listings') return Response.json({ listings: state.listings });
    const chosen = /^(PUT|POST) \/instruments\/([^/]+)\/(listing|join)$/.exec(route);
    if (chosen !== null) {
      const instrumentId = chosen[2] ?? '';
      if (chosen[3] === 'join') {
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
    if (route.includes(' /connections')) return answerConnections(route, body);
    if (route === 'GET /reminders') return Response.json({ reminders: state.reminders });
    if (route === 'GET /forecast') return Response.json({ plan: state.forecast });
    if (route === 'PUT /forecast') {
      state.forecast = ForecastInput.parse(body);
      return done();
    }
    if (route.includes(' /goals')) return answerGoals(route, body);
    if (route.includes(' /fees')) return answerFees(route, body);
    if (route.includes(' /savers')) return answerSavers(route, body);
    if (route.includes(' /spending')) return answerSpending(method, route, body);
    if (route.includes(' /bills')) return answerBills(method, route, body);
    if (route === 'GET /growth') {
      return Response.json({
        growth: growth(all, from),
        accounts: all.flatMap((s) => {
          const own = growth([s], from);
          return own === null ? [] : [{ id: s.account.id, summary: own.summary }];
        }),
        worth: netWorthOf(
          all.map((s) => s.values.map((v) => ({ date: v.date, value: v.amount }))),
          from,
        ),
        past: state.past,
      });
    }
    if (route === 'GET /benchmark') return Response.json(benchmark(from));
    if (route === 'PUT /benchmark') {
      state.benchmark = BenchmarkChange.parse(body).benchmark;
      return done();
    }
    if (route === 'GET /overlap') {
      const none = { total: 0, known: 0, companies: [], countries: [], sectors: [] };
      return Response.json(state.overlap ?? { ...none, pairs: [], parts: [] });
    }
    if (route === 'GET /mix') {
      const { mix: amounts, unsorted, mixTarget: target } = state;
      return Response.json({ amounts, unsorted, target });
    }
    if (route === 'PUT /mix/target') {
      state.mixTarget = MixTargetChange.parse(body).target;
      return done();
    }
    if (route === 'PUT /overlap/stand-in') {
      state.standIns.push(StandInChange.parse(body));
      return done();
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
    if (grown !== undefined) {
      const past = state.past.find((p) => p.accountId === grown.account.id) ?? null;
      return Response.json({ growth: growth([grown], from), past });
    }
    if (route === 'POST /accounts/values') {
      const { date, values } = NewValues.parse(body);
      for (const { accountId, amount } of values) {
        state.accounts.get(accountId)?.values.push({ date, amount, source: 'manual' });
      }
      return done();
    }
    if (route === 'GET /export') return new Response('a zip file');
    if (route === 'GET /paid') return Response.json(paidByYear());
    if (route === 'POST /transfers') return transfer(NewTransfer.parse(body));
    const taxBand = /^PUT \/allowances\/(\d+)\/tax-band$/.exec(route);
    if (taxBand !== null) {
      state.taxBands.set(Number(taxBand[1]), TaxBandChange.parse(body).band);
      return done();
    }
    const losses = /^PUT \/allowances\/(\d+)\/earlier-losses$/.exec(route);
    if (losses !== null) {
      const { amount } = EarlierLossesChange.parse(body);
      if (amount === null) state.earlierLosses.delete(Number(losses[1]));
      else state.earlierLosses.set(Number(losses[1]), amount);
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
    const dismissed = /^POST \/accounts\/([^/]+)\/gap\/dismiss$/.exec(route)?.[1];
    if (dismissed !== undefined) {
      const gap = state.accounts.get(dismissed)?.gap;
      if (gap == null) return problem(404, 'not_found');
      gap.dismissed = true;
      return done();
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
  return { state, add, pay };
}

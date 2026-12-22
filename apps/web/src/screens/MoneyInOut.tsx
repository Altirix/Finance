import {
  addedFor,
  HOME_CURRENCY,
  isInPaidTotal,
  taxYearName,
  taxYearOf,
  type PaidHistory,
  type PaidYear,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { paidQuery } from '../api/queries';
import { inBackground } from '../app/background';
import { useLocation, useNavigate, useSearchParams } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HistoryIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { MoneyRow } from '../components/MoneyRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { taxYearDays } from '../components/TaxYearCard';
import { listNames } from '../components/words';
import '../styles/paid-years.css';

const ALL = 'all';

type PaidAccount = PaidHistory['accounts'][number];

/** What was put into accounts and taken out of them, tax year by tax year. */
export function MoneyInOut() {
  const history = useQuery(paidQuery);
  return (
    <Screen title="Money in and out" backTo="/accounts">
      <Loaded query={history}>{(data) => <History history={data} />}</Loaded>
    </Screen>
  );
}

function History({ history }: { history: PaidHistory }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const [openYear, setOpenYear] = useState<number | null>(null);
  // The address keeps the choice, so an account's page can open its own history.
  const account = history.accounts.find((a) => a.id === search.get('account'));
  const years = account?.years ?? history.total;
  const currency = account?.currency ?? HOME_CURRENCY;
  const open = years.find((y) => y.year === openYear);
  const nameOf = (id: string) => history.accounts.find((a) => a.id === id)?.name ?? 'All accounts';
  const own = years.reduce((sum, y) => sum + y.own, 0);
  const out = years.reduce((sum, y) => sum + y.out, 0);
  const show = (id: string) =>
    inBackground(
      navigate(
        { pathname: location.pathname, search: id === ALL ? '' : `?account=${id}` },
        { replace: true, state: location.state },
      ),
    );
  return (
    <div className="stack">
      {years.length === 0 ? null : (
        <AmountHero
          label="Your money in, less money out"
          sub={`${formatAmount(own, currency)} paid in · ${formatAmount(out, currency)} taken out`}
        >
          <Money text={formatAmount(own - out, currency)} />
        </AmountHero>
      )}
      <Beside>
        <Card id="paid-shown" title="Show">
          <Rows>
            <SelectRow
              id="paid-account"
              label="Account"
              value={account?.id ?? ALL}
              options={[ALL, ...history.accounts.map((a) => a.id)]}
              name={nameOf}
              onChange={show}
            />
          </Rows>
        </Card>
      </Beside>
      {years.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon />}
          title="No payments yet"
          text="Open an account and choose Add payment to record money paid in or taken out."
        />
      ) : (
        <Card id="paid-years" title="Tax years">
          <Years years={years} currency={currency} onOpen={setOpenYear} />
        </Card>
      )}
      <Beside>{account === undefined ? <LeftOut accounts={history.accounts} /> : null}</Beside>
      {open === undefined ? null : (
        <YearSheet
          year={open}
          currency={currency}
          accounts={account === undefined ? history.accounts.filter(isInPaidTotal) : []}
          onClose={() => setOpenYear(null)}
        />
      )}
    </div>
  );
}

const SERIES = [
  { id: 'own', name: 'You paid in', amountOf: (y: PaidYear) => y.own },
  { id: 'added', name: 'Added for you', amountOf: addedFor },
  { id: 'out', name: 'Taken out', amountOf: (y: PaidYear) => y.out },
] as const;

/** Each year's money in as one bar and its money out as another, all on one scale. The marks name the colours. */
function Years(props: {
  years: readonly PaidYear[];
  currency: string;
  onOpen: (year: number) => void;
}) {
  const { years, currency } = props;
  const most = Math.max(1, ...years.map((y) => Math.max(y.own + addedFor(y), y.out)));
  const part = (id: (typeof SERIES)[number]['id'], amount: number) =>
    amount <= 0 ? null : (
      <span
        className={`paid-bar__part paid-bar__part--${id}`}
        style={{ width: `${(amount / most) * 100}%` }}
      />
    );
  return (
    <Rows>
      {years.map((y) => (
        <li key={y.year}>
          <button
            type="button"
            className="split-line link-row value-row paid-year"
            onClick={() => props.onOpen(y.year)}
          >
            <span className="paid-year__name">
              {taxYearName(y.year)}
              {y.year === taxYearOf(today()) ? (
                <span className="split-line__sub">So far</span>
              ) : null}
            </span>
            <span className="paid-year__amounts">
              {SERIES.filter((s) => s.id === 'own' || s.amountOf(y) !== 0).map((s) => (
                <span key={s.id} className="paid-year__amount">
                  <span className="text-meta">
                    <span
                      className={`paid-year__mark paid-bar__part--${s.id}`}
                      aria-hidden="true"
                    />
                    {s.name}
                  </span>{' '}
                  <span className="text-amount">{formatAmount(s.amountOf(y), currency)}</span>
                </span>
              ))}
            </span>
            <span className="paid-year__bars" aria-hidden="true">
              <span className="paid-bar">
                {part('own', y.own)}
                {part('added', addedFor(y))}
              </span>
              {y.out > 0 ? <span className="paid-bar">{part('out', y.out)}</span> : null}
            </span>
          </button>
        </li>
      ))}
    </Rows>
  );
}

const DETAILS = [
  { label: 'You paid in', key: 'own' },
  { label: 'Employer', key: 'employer' },
  { label: 'Tax relief', key: 'relief' },
  { label: 'Government bonus', key: 'bonus' },
  { label: 'Taken out', key: 'out' },
  { label: 'Transferred in', key: 'transferIn', sub: 'From another provider, not a new payment' },
  { label: 'Transferred out', key: 'transferOut', sub: 'To another provider, not taken out' },
] as const;

/** One year in full: every kind of money, then each account. */
function YearSheet(props: {
  year: PaidYear;
  currency: string;
  /** Listed under the year; none when the year is of one account. */
  accounts: readonly PaidAccount[];
  onClose: () => void;
}) {
  const { year, currency, onClose } = props;
  const rows = props.accounts.flatMap((a) => {
    const own = a.years.find((y) => y.year === year.year);
    if (own === undefined) return [];
    const parts = DETAILS.filter((d) => own[d.key] !== 0);
    return parts.length === 0 ? [] : [{ id: a.id, name: a.name, own, parts }];
  });
  return (
    <Sheet title={`Tax year ${taxYearName(year.year)}`} onClose={onClose}>
      <div className="stack">
        <p className="text-meta">{taxYearDays(year.year)}</p>
        <Card id="paid-year-kinds" title="In and out">
          <Rows>
            {DETAILS.filter((d) => d.key === 'own' || d.key === 'out' || year[d.key] !== 0).map(
              (d) => (
                <MoneyRow
                  key={d.key}
                  label={d.label}
                  sub={'sub' in d ? d.sub : undefined}
                  amount={year[d.key]}
                  currency={currency}
                />
              ),
            )}
          </Rows>
        </Card>
        {rows.map((a) => (
          <Card key={a.id} id={`paid-year-${a.id}`} title={a.name}>
            <Rows>
              {a.parts.map((d) => (
                <MoneyRow key={d.key} label={d.label} amount={a.own[d.key]} currency={currency} />
              ))}
            </Rows>
          </Card>
        ))}
      </div>
    </Sheet>
  );
}

/** What the total does not cover, so a missing payment is not read as none made. */
function LeftOut({ accounts }: { accounts: readonly PaidAccount[] }) {
  const silent = accounts.filter((a) => isInPaidTotal(a) && a.years.length === 0);
  const foreign = accounts.some((a) => a.currency !== HOME_CURRENCY);
  const bank = accounts.some((a) => a.currency === HOME_CURRENCY && !isInPaidTotal(a));
  return (
    <>
      {silent.length === 0 ? null : (
        <p className="text-meta">
          No payments are recorded for {listNames(silent.map((a) => a.name))}, so this may not be
          everything you put in.
        </p>
      )}
      {bank ? <p className="text-meta">Bank and savings accounts are not in the total.</p> : null}
      {foreign ? (
        <p className="text-meta">Accounts in another currency are not in the total.</p>
      ) : null}
    </>
  );
}

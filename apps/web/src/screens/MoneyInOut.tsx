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
import { About } from '../components/About';
import { Card, List, Row, Rows } from '../components/Card';
import { today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HistoryIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Picker, Pickers } from '../components/Picker';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { taxYearDays } from '../components/TaxYearPicker';
import { listNames } from '../components/words';
import { NoAccounts } from './NoAccounts';

const ALL = 'all';

type PaidAccount = PaidHistory['accounts'][number];

/** What was put into accounts and taken out of them, tax year by tax year. */
export function MoneyInOut() {
  const history = useQuery(paidQuery);
  return (
    <Screen title="Money in and out" backTo="/more">
      <Loaded query={history}>
        {(data) => (data.accounts.length === 0 ? <NoAccounts /> : <History history={data} />)}
      </Loaded>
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
      <Pickers>
        <Picker
          id="paid-account"
          label="Account"
          value={account?.id ?? ALL}
          options={[ALL, ...history.accounts.map((a) => a.id)]}
          name={nameOf}
          onChange={show}
        />
      </Pickers>
      {years.length === 0 ? null : (
        <AmountHero
          label="Your money in, less money out"
          sub={`${formatAmount(own, currency)} paid in · ${formatAmount(out, currency)} taken out`}
        >
          <Money text={formatAmount(own - out, currency)} />
        </AmountHero>
      )}
      {years.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon />}
          title="No payments yet"
          text="Open an account and choose Add payment to record money paid in or taken out."
        />
      ) : (
        <Years years={years} currency={currency} onOpen={setOpenYear} />
      )}
      <About>
        <p>
          A tax year runs from 6 April to 5 April. Added for you is what an employer paid, tax
          relief and the government bonus.
        </p>
        {account === undefined ? <LeftOut accounts={history.accounts} /> : null}
      </About>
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

/** What each year brought in from the person, as bars on one scale. A year opens in full. */
function Years(props: {
  years: readonly PaidYear[];
  currency: string;
  onOpen: (year: number) => void;
}) {
  const { years, currency } = props;
  const most = Math.max(1, ...years.map((y) => y.own));
  return (
    <List id="paid-years" title="You paid in">
      <Rows>
        {years.map((y) => (
          <Row
            key={y.year}
            label={taxYearName(y.year)}
            sub={besideText(y, currency)}
            value={formatAmount(y.own, currency)}
            meter={{ limit: most, used: y.own, color: 'var(--color-primary)' }}
            onClick={() => props.onOpen(y.year)}
          />
        ))}
      </Rows>
    </List>
  );
}

/** "So far · £ 2,050.00 added for you · £ 1,500.00 taken out" */
const besideText = (y: PaidYear, currency: string): string | undefined =>
  [
    y.year === taxYearOf(today()) ? 'So far' : '',
    addedFor(y) === 0 ? '' : `${formatAmount(addedFor(y), currency)} added for you`,
    y.out === 0 ? '' : `${formatAmount(y.out, currency)} taken out`,
  ]
    .filter((part) => part !== '')
    .join(' · ') || undefined;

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
                <Row
                  key={d.key}
                  label={d.label}
                  sub={'sub' in d ? d.sub : undefined}
                  value={formatAmount(year[d.key], currency)}
                />
              ),
            )}
          </Rows>
        </Card>
        {rows.map((a) => (
          <Card key={a.id} id={`paid-year-${a.id}`} title={a.name}>
            <Rows>
              {a.parts.map((d) => (
                <Row key={d.key} label={d.label} value={formatAmount(a.own[d.key], currency)} />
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
        <p>
          No payments are recorded for {listNames(silent.map((a) => a.name))}, so this may not be
          everything you put in.
        </p>
      )}
      {bank ? <p>Bank and savings accounts are not in the total.</p> : null}
      {foreign ? <p>Accounts in another currency are not in the total.</p> : null}
    </>
  );
}

import {
  HOME_CURRENCY,
  planSavers,
  SAVINGS_ALLOWANCE,
  type SaverPlan,
  type SaverResult,
  type SaversAnswer,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { saversQuery } from '../api/queries';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Card, PlainRows, Row, Rows } from '../components/Card';
import { monthText, today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { CalendarIcon, PlusIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { MainActions } from '../components/MainActions';
import { formatAmount, formatChange } from '../components/money';
import { Notice } from '../components/Notice';
import { RowSheet } from '../components/RowSheet';
import { Screen } from '../components/Screen';
import { useEditing } from '../components/useEditing';
import { listNames } from '../components/words';
import { SaverMoneySheet, SaverSheet } from './SaverForms';

type Saver = SaversAnswer['savers'][number];
type Editing = { kind: 'money' } | { kind: 'saver'; saver: Saver | null };

const amountText = (amount: number) => formatAmount(amount, HOME_CURRENCY);

/** What to pay into which regular saver each month for the most interest. */
export function RegularSavers() {
  const answer = useQuery(saversQuery);
  const { editing, edit, toast, sheet } = useEditing<Editing>();
  return (
    <Screen title="Regular savers" backTo="/more" toast={toast}>
      <Loaded query={answer}>
        {(data) => (
          <>
            <Planner answer={data} onEdit={edit} />
            {editing?.kind === 'money' ? <SaverMoneySheet money={data.money} {...sheet} /> : null}
            {editing?.kind === 'saver' ? <SaverSheet saver={editing.saver} {...sheet} /> : null}
          </>
        )}
      </Loaded>
    </Screen>
  );
}

function Planner({ answer, onEdit }: { answer: SaversAnswer; onEdit: (what: Editing) => void }) {
  const { money, savers } = answer;
  const day = today();
  const plan = useMemo(
    () => (money === null ? null : planSavers(money, savers, day)),
    [money, savers, day],
  );
  if (money === null || plan === null) {
    return (
      <EmptyState
        icon={<CalendarIcon />}
        title="Get the most from regular savers"
        text="Say what you can save, then add the savers you have or could open. Finance works out what to pay into each one every month."
        action={
          <button type="button" className="button" onClick={() => onEdit({ kind: 'money' })}>
            Add your savings
          </button>
        }
      />
    );
  }
  const nameOf = (id: string) => savers.find((s) => s.id === id)?.name ?? '';
  const ended = plan.savers.filter((s) => s.state === 'ended').map((s) => nameOf(s.id));
  return (
    <div className="stack">
      <AmountHero
        label="Extra interest in 12 months"
        sub={`${amountText(plan.interest)} with this plan, ${amountText(plan.easyInterest)} if it all stays in easy access${money.taxBand === null ? '' : ', after tax'}`}
      >
        <Money text={formatChange(plan.interest - plan.easyInterest, HOME_CURRENCY)} />
      </AmountHero>
      <MainActions grow>
        <button
          type="button"
          className="button"
          onClick={() => onEdit({ kind: 'saver', saver: null })}
        >
          <PlusIcon className="icon" />
          Add saver
        </button>
      </MainActions>
      <Notice tone="warning">
        {plan.short &&
          'There is not enough money for the payments that are due every month. The plan leaves those savers out.'}
      </Notice>
      <Notice tone="warning">
        {ended.length > 0 &&
          `${listNames(ended)} ${ended.length === 1 ? 'has' : 'have'} ended. Add what was paid out to your savings, then remove it or enter the new one.`}
      </Notice>
      <ThisMonth plan={plan} nameOf={nameOf} />
      <Card id="saver-money" title="Your savings">
        <Rows>
          <Row
            label="Ready to pay in"
            sub={`${amountText(money.monthly)} more each month, ${rateText(money.easyRate)} in easy access`}
            value={amountText(money.available)}
            onClick={() => onEdit({ kind: 'money' })}
          />
        </Rows>
      </Card>
      <Card id="savers" title="Savers">
        {savers.length === 0 ? (
          <p className="empty-line">Add the savers you have, and any you could open.</p>
        ) : (
          <Rows>
            {savers.map((saver, i) => (
              <Row
                key={saver.id}
                label={saver.name}
                sub={saverText(saver, plan.savers[i])}
                value={resultText(plan.savers[i])}
                onClick={() => onEdit({ kind: 'saver', saver })}
              />
            ))}
          </Rows>
        )}
      </Card>
      <Notice tone="warning">
        {plan.taxable.savers + plan.taxable.easy > SAVINGS_ALLOWANCE.basic &&
          'The interest is above every savings allowance, so some of it can be taxed.'}
      </Notice>
      <PlainRows>
        <RowSheet label="Month by month" sub="What to pay in, and what stays in easy access">
          <Card id="saver-months" title="The next 12 months">
            <Rows>
              {plan.months.map(({ month, payments, left }) => (
                <Row
                  key={month}
                  label={monthText(month)}
                  sub={[
                    ...payments.map((p) => `${nameOf(p.id)} ${amountText(p.amount)}`),
                    `${amountText(left)} left in easy access`,
                  ].join(' · ')}
                  value={amountText(payments.reduce((sum, p) => sum + p.amount, 0))}
                />
              ))}
            </Rows>
          </Card>
        </RowSheet>
        <AllowanceRow plan={plan} />
      </PlainRows>
      <About>
        <p>
          An estimate with today&apos;s rates. Each saver shows the interest on what the plan pays
          in, before tax. Money stays in a saver until it ends. Interest counts in the tax year it
          is paid in, and other savings count towards the allowance too.
        </p>
      </About>
    </div>
  );
}

/** The interest that can be taxed. Which allowance applies depends on the person's income. */
function AllowanceRow({ plan }: { plan: SaverPlan }) {
  const { savers, easy } = plan.taxable;
  return (
    <RowSheet
      label="Towards your savings allowance"
      sub="Interest that can be taxed"
      value={amountText(savers + easy)}
    >
      <Card id="saver-taxable" title="Interest">
        <Rows>
          <Row label="From the savers" value={amountText(savers)} />
          <Row label="From easy access" value={amountText(easy)} />
          <Row
            label="In all"
            sub={`Tax-free up to ${amountText(SAVINGS_ALLOWANCE.basic)} at the basic rate, ${amountText(SAVINGS_ALLOWANCE.higher)} at the higher rate`}
            value={amountText(savers + easy)}
          />
        </Rows>
      </Card>
    </RowSheet>
  );
}

function ThisMonth({ plan, nameOf }: { plan: SaverPlan; nameOf: (id: string) => string }) {
  const [now] = plan.months;
  if (now === undefined) return null;
  return (
    <>
      <Card id="saver-now" title={`Pay in this month · ${monthText(now.month)}`}>
        <Rows>
          {now.payments.map((p) => (
            <Row key={p.id} label={nameOf(p.id)} value={formatAmount(p.amount, HOME_CURRENCY)} />
          ))}
          <Row label="Keep in easy access" value={formatAmount(now.left, HOME_CURRENCY)} />
        </Rows>
      </Card>
      {plan.roomNow === 0 ? null : (
        <p className="text-meta">
          Your savers could take {amountText(plan.roomNow)} more this month at a better rate than
          easy access.
        </p>
      )}
    </>
  );
}

/** "6.50" as "6.5%". */
const rateText = (rate: string) => `${Number(rate)}%`;

function saverText(saver: Saver, result: SaverResult | undefined): string {
  const { opened, monthlyMax, monthlyMin, withdrawals } = saver;
  return [
    rateText(saver.rate),
    `up to ${amountText(monthlyMax)} a month${monthlyMin === 0 ? '' : `, at least ${amountText(monthlyMin)}`}`,
    opened === null
      ? 'not open yet'
      : `${withdrawals ? 'ends' : 'locked until'} ${monthText(result?.endMonth ?? opened.endsOn.slice(0, 7))}`,
    ...(result?.state === 'low' ? ['easy access pays more'] : []),
  ].join(' · ');
}

function resultText(result: SaverResult | undefined): string {
  switch (result?.state) {
    case 'used':
      return formatChange(result.interest, HOME_CURRENCY);
    case 'low':
      return 'Not used';
    case 'ended':
      return 'Ended';
    default:
      return 'Not needed';
  }
}

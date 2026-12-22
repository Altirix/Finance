import {
  ALLOWANCE_CURRENCY,
  limitsOf,
  SAVINGS_ALLOWANCE,
  TAX_BANDS,
  taxYearEnd,
  taxYearName,
  taxYearOf,
  taxYearStart,
  type AllowanceAnswer,
  type PensionLimitKind,
  type TaxBand,
  type TaxYearChange,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, allowancesQuery } from '../api/queries';
import { ActionRow, Card, LinkRow, Row, Rows, SelectRow } from '../components/Card';
import { Beside } from '../components/Beside';
import { BottomSheet } from '../components/BottomSheet';
import { dayText, today } from '../components/dates';
import { FieldProblems, FieldRow, problemsOf } from '../components/FieldRow';
import { amountToInputText, cleanAmountText, formatAmount } from '../components/money';
import { FieldError, Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { useModal } from '../components/useModal';
import { useSubmit } from '../components/useSubmit';
import { useTask } from '../components/useTask';
import { readAmount } from './amount-text';
import { LoadProblem, Skeleton } from './parts';
import '../styles/allowance-bar.css';
import '../styles/details-card.css';

type Summary = AllowanceAnswer['summary'];

const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);

/** What can still be paid into ISAs and pensions in a tax year, and earned as interest. */
export function Allowances() {
  const [year, setYear] = useState<number | null>(null);
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState<number | null>(null);
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title="Allowances" />
      {answer.data !== undefined ? (
        <AllowanceCards answer={answer.data} onYear={setYear} onEdit={setEditing} />
      ) : answer.isError ? (
        <LoadProblem error={answer.error} onRetry={() => void answer.refetch()} />
      ) : (
        <Skeleton />
      )}
      {editing === null ? null : (
        <YearSheet
          year={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            toast.show('Saved.');
          }}
        />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

interface AllowanceCardsProps {
  answer: AllowanceAnswer;
  onYear: (year: number) => void;
  onEdit: (year: number) => void;
}

function AllowanceCards({ answer, onYear, onEdit }: AllowanceCardsProps) {
  const { years, summary } = answer;
  const { year, isa, lifetime, notCounted } = summary;
  const running = year === taxYearOf(today());
  const leftLabel = running ? 'Left to pay in' : 'Not used';
  return (
    <div className="stack">
      <Beside>
        <Card id="tax-year" title="Tax year">
          <Rows>
            <SelectRow
              id="year"
              label="Year"
              sub={`${dayText(taxYearStart(year))} to ${dayText(taxYearEnd(year))}`}
              value={String(year)}
              options={years.map(String)}
              name={(y) => taxYearName(Number(y))}
              onChange={(y) => onYear(Number(y))}
            />
          </Rows>
        </Card>
      </Beside>
      {summary.limitsKnown ? null : (
        <Notice tone="warning">
          The limits for {taxYearName(year)} are not in the app yet. These are the last known ones.
        </Notice>
      )}
      {notCounted === 0 ? null : (
        <Notice>
          {notCounted === 1 ? '1 account is' : `${notCounted} accounts are`} in another currency and
          not counted.
        </Notice>
      )}
      <Card id="isa-allowance" title="All ISAs">
        <Meter {...isa} color="var(--color-group-isas)" />
        <Rows>
          <AmountRow label={leftLabel} amount={isa.left} />
          <AmountRow label="Paid in" sub={`of ${pounds(isa.limit)}`} amount={isa.used} />
          {isa.accounts
            .filter((a) => a.used > 0)
            .map((a) => (
              <AmountRow key={a.id} label={a.name} amount={a.used} />
            ))}
        </Rows>
        <OverLimit {...isa} />
      </Card>
      {lifetime === null ? null : (
        <Card id="lifetime-allowance" title="Lifetime ISA">
          <Meter {...lifetime} color="var(--color-group-isas)" />
          <Rows>
            <AmountRow
              label={leftLabel}
              sub={
                lifetime.left < lifetime.limit - lifetime.used
                  ? 'Held down by your ISA total'
                  : undefined
              }
              amount={lifetime.left}
            />
            <AmountRow
              label="Paid in"
              sub={`of ${pounds(lifetime.limit)}, also in your ISA total`}
              amount={lifetime.used}
            />
            <AmountRow label="Bonus on these payments" sub="25%" amount={lifetime.bonusDue} />
            <AmountRow
              label="Bonus received this year"
              sub="Not a payment and not growth"
              amount={lifetime.bonusReceived}
            />
          </Rows>
          <OverLimit {...lifetime} />
        </Card>
      )}
      <PensionCards summary={summary} leftLabel={leftLabel} onEdit={onEdit} />
      <Beside>
        <InterestCard key={year} year={year} interest={answer.interest} />
      </Beside>
    </div>
  );
}

const LIMIT_NAMES: Record<PensionLimitKind, string> = {
  standard: 'Standard',
  tapered: 'Lower: high income',
  drawn: 'Lower: already drawn from',
};

function PensionCards({
  summary,
  leftLabel,
  onEdit,
}: {
  summary: Summary;
  leftLabel: string;
  onEdit: (year: number) => void;
}) {
  const { pension, year } = summary;
  const running = year === taxYearOf(today());
  const missing = pension.carried.some((c) => c.total === null);
  const carries = pension.limitKind !== 'drawn' && pension.carried.length > 0;
  return (
    <>
      <Card id="pension-allowance" title="Pensions">
        <Meter {...pension} color="var(--color-group-pensions)" />
        <Rows>
          <AmountRow label={leftLabel} sub="From this year's limit" amount={pension.left} />
          <AmountRow
            label="Paid in"
            sub={`of ${pounds(pension.limit)}${pension.totalGiven ? ', the total you gave' : ''}`}
            amount={pension.used}
          />
          <AmountRow label="You" amount={pension.own} />
          <AmountRow label="Employer" amount={pension.employer} />
          <AmountRow label="Tax relief" amount={pension.relief} />
          <li>
            <ActionRow
              Icon={null}
              label="Your limit"
              value={LIMIT_NAMES[pension.limitKind]}
              onClick={() => onEdit(year)}
            />
          </li>
        </Rows>
        {carries ? null : <OverLimit {...pension} />}
      </Card>
      {carries ? (
        <Card id="carried-forward" title="Unused from earlier years">
          <Rows>
            {pension.carried.map((c) => (
              <li key={c.year}>
                <ActionRow
                  Icon={null}
                  label={taxYearName(c.year)}
                  sub={
                    c.total === null ? 'Not counted yet' : `${pounds(c.total)} paid in that year`
                  }
                  value={c.total === null ? 'Add total' : pounds(c.unused)}
                  onClick={() => onEdit(c.year)}
                />
              </li>
            ))}
            <AmountRow
              label={running ? 'Left in total' : 'Not used in total'}
              sub="This year's limit is used first, then the oldest year"
              amount={pension.leftWithCarried}
            />
          </Rows>
          {pension.used > pension.limit && pension.leftWithCarried === 0 ? (
            <Notice tone="warning">
              {pounds(pension.used - pension.limit)} is above this year&apos;s limit.{' '}
              {missing
                ? 'Add the totals of earlier years to see if they cover it.'
                : 'Check whether the earlier years cover all of it.'}
            </Notice>
          ) : null}
        </Card>
      ) : null}
      <p className="text-meta">
        You also only get tax relief on your own payments up to what you earn in the year. This is
        not tax advice.
      </p>
    </>
  );
}

const BAND_NAMES: Record<TaxBand | 'unknown', string> = {
  unknown: 'Choose',
  basic: 'Basic rate',
  higher: 'Higher rate',
  additional: 'Additional rate',
};

/** Interest that can be taxed, against the allowance of the person's tax band. */
function InterestCard({ year, interest }: { year: number; interest: AllowanceAnswer['interest'] }) {
  const { band, total, allowance, accounts, notCounted } = interest;
  const task = useTask(problemText);
  return (
    <>
      <Card id="interest-allowance" title="Taxable interest">
        {allowance === null ? null : <Meter {...allowance} color="var(--color-group-cash)" />}
        <Rows>
          {allowance === null ? null : (
            <AmountRow label="Tax-free interest left" amount={allowance.left} />
          )}
          <AmountRow
            label="Interest earned"
            sub={allowance === null ? undefined : `of ${pounds(allowance.limit)} tax-free`}
            amount={total}
          />
          {accounts.map((a) => (
            <LinkRow key={a.id} to={`/accounts/${a.id}`} label={a.name} value={pounds(a.amount)} />
          ))}
          <SelectRow
            id="tax-band"
            label="Your income tax band"
            sub={
              band === null
                ? `Sets your allowance: ${pounds(SAVINGS_ALLOWANCE.basic)}, ${pounds(SAVINGS_ALLOWANCE.higher)} or none`
                : undefined
            }
            value={band ?? 'unknown'}
            options={['unknown', ...TAX_BANDS]}
            name={(b) => BAND_NAMES[b]}
            disabled={task.busy}
            onChange={(b) =>
              task.run(async () => {
                await api.setTaxBand(year, { band: b === 'unknown' ? null : b });
                await accountsChanged();
              })
            }
          />
        </Rows>
        <FieldError>{task.problem}</FieldError>
        {allowance === null || total <= allowance.limit ? null : (
          <Notice tone="warning">
            {pounds(total - allowance.limit)} is above your allowance and may be taxed.
          </Notice>
        )}
        {notCounted === 0 ? null : (
          <Notice>
            Interest from {notCounted === 1 ? '1 account' : `${notCounted} accounts`} in another
            currency is not counted, but it can be taxed too.
          </Notice>
        )}
      </Card>
      <p className="text-meta">
        Interest in savings, current and general investment accounts. ISAs, pensions and crypto are
        left out. Your band depends on all your income, interest included. With a low income, more
        of your interest can be tax-free.
      </p>
    </>
  );
}

/** The bar only repeats the rows under it, so it is hidden from screen readers. */
function Meter({ limit, used, color }: { limit: number; used: number; color: string }) {
  const percent = limit === 0 ? 0 : Math.min(100, (used / limit) * 100);
  return (
    <div className="allowance-bar" aria-hidden="true">
      <span className="allowance-bar__used" style={{ width: `${percent}%`, color }} />
    </div>
  );
}

function AmountRow({ label, sub, amount }: { label: ReactNode; sub?: ReactNode; amount: number }) {
  return (
    <Row label={label} sub={sub}>
      <span className="text-amount split-line__amount">{pounds(amount)}</span>
    </Row>
  );
}

function OverLimit({ limit, used }: { limit: number; used: number }) {
  if (used <= limit) return null;
  return <Notice tone="warning">{pounds(used - limit)} is above the limit.</Notice>;
}

interface YearSheetProps {
  year: number;
  onClose: () => void;
  onDone: () => void;
}

/** What only the person knows about a year: its pension limit and, once it is over, its total. */
function YearSheet({ year, onClose, onDone }: YearSheetProps) {
  const titleId = useId();
  const answer = useQuery(allowancesQuery(year));
  const [busy, setBusy] = useState(false);
  const modal = useModal(onClose, busy);
  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={`Pensions ${taxYearName(year)}`}
      closeLabel="Close"
      busy={busy}
      onClose={onClose}
    >
      {answer.data !== undefined ? (
        <YearForm answer={answer.data} onBusy={setBusy} onDone={onDone} />
      ) : answer.isError ? (
        <LoadProblem error={answer.error} onRetry={() => void answer.refetch()} />
      ) : (
        <Skeleton />
      )}
    </BottomSheet>
  );
}

function YearForm({
  answer,
  onBusy,
  onDone,
}: {
  answer: AllowanceAnswer;
  onBusy: (busy: boolean) => void;
  onDone: () => void;
}) {
  const { facts, summary } = answer;
  const { year, pension } = summary;
  const over = year < taxYearOf(today());
  const recorded = pension.own + pension.employer + pension.relief;
  const { limits } = limitsOf(year);
  const toText = (amount: number) => amountToInputText(amount, ALLOWANCE_CURRENCY);

  const [kind, setKind] = useState<PensionLimitKind>(facts.pensionLimit);
  const [limitText, setLimitText] = useState(
    facts.taperedLimit === null ? '' : toText(facts.taperedLimit),
  );
  const [totalText, setTotalText] = useState(
    facts.pensionTotal !== null
      ? toText(facts.pensionTotal)
      : over && recorded > 0
        ? toText(recorded)
        : '',
  );

  const limit = readAmount(limitText, ALLOWANCE_CURRENCY);
  const total = totalText.trim() === '' ? null : readAmount(totalText, ALLOWANCE_CURRENCY);
  const limitError =
    kind !== 'tapered'
      ? null
      : (limit.error ??
        (limit.amount < limits.pensionTaperedMin || limit.amount > limits.pension
          ? `Enter ${pounds(limits.pensionTaperedMin)} to ${pounds(limits.pension)}`
          : null));
  const totalError =
    total === null
      ? null
      : (total.error ?? (total.amount < 0 ? 'Enter an amount, or 0 for none' : null));

  const form = useSubmit(problemText, () => {
    if (limitError !== null) return 'tapered-limit';
    if (totalError !== null) return 'pension-total';
    const change: TaxYearChange = {
      pensionLimit: kind,
      taperedLimit: kind === 'tapered' ? limit.amount : null,
      pensionTotal: over ? (total?.amount ?? null) : null,
    };
    return async () => {
      onBusy(true);
      try {
        await api.setTaxYear(year, change);
        await accountsChanged();
      } finally {
        onBusy(false);
      }
      onDone();
    };
  });
  const shown = (error: string | null) => (form.attempted ? error : null);
  return (
    <form noValidate className="stack" onSubmit={form.onSubmit}>
      <Card id="year-facts" title="Your figures">
        <Rows>
          {over ? (
            <FieldRow
              id="pension-total"
              name="pension-total"
              label="Total paid in"
              unit={ALLOWANCE_CURRENCY}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Not given"
              value={totalText}
              error={shown(totalError)}
              onChange={(event) => setTotalText(cleanAmountText(event.target.value))}
            />
          ) : null}
          <SelectRow
            id="limit-kind"
            label="Limit"
            value={kind}
            options={['standard', 'tapered', 'drawn']}
            name={(k) => LIMIT_NAMES[k]}
            onChange={setKind}
          />
          {kind === 'tapered' ? (
            <FieldRow
              id="tapered-limit"
              name="tapered-limit"
              label="Your lower limit"
              unit={ALLOWANCE_CURRENCY}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={limitText}
              error={shown(limitError)}
              onChange={(event) => setLimitText(cleanAmountText(event.target.value))}
            />
          ) : null}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: 'pension-total', value: totalText, error: shown(totalError) },
          { id: 'tapered-limit', value: limitText, error: shown(limitError) },
        ])}
      />
      {over ? (
        <p className="text-meta">
          Add up all your pensions for the year: you, your employer and tax relief. Enter 0 if you
          had a pension but nothing was paid in. Leave it empty if you had no pension that year.
        </p>
      ) : null}
      {kind === 'standard' ? null : (
        <p className="text-meta">
          {kind === 'tapered'
            ? 'For a year with a high income: since 2023-24, above £200,000, and above £260,000 with pension payments added.'
            : `For a year in which you had already taken taxable money from a pension. The limit is ${pounds(limits.pensionDrawn)} and earlier years cannot be added.`}
        </p>
      )}
      <FieldError>{form.problem}</FieldError>
      <button type="submit" className="button button--block" disabled={form.busy}>
        {form.busy ? 'Saving' : 'Save'}
      </button>
    </form>
  );
}

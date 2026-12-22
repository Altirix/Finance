import {
  ALLOWANCE_CURRENCY,
  limitsOf,
  SAVINGS_ALLOWANCE,
  TAX_BANDS,
  taxYearName,
  taxYearOf,
  type AllowanceAnswer,
  type PensionLimitKind,
  type TaxBand,
  type TaxYearChange,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, allowancesQuery } from '../api/queries';
import { ActionRow, Card, LinkRow, Rows, SelectRow } from '../components/Card';
import { Beside } from '../components/Beside';
import { today } from '../components/dates';
import { AmountRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { Loaded } from '../components/Loaded';
import { Meter } from '../components/Meter';
import { amountToInputText, formatAmount } from '../components/money';
import { MoneyRow } from '../components/MoneyRow';
import { FieldError, Notice } from '../components/Notice';
import { SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { TaxYearCard } from '../components/TaxYearCard';
import { useToast } from '../components/Toast';
import { useSubmit } from '../components/useSubmit';
import { useTask } from '../components/useTask';
import { plural } from '../components/words';
import { readAmount } from './amount-text';

type Summary = AllowanceAnswer['summary'];

const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);

/** What can still be paid into ISAs and pensions in a tax year, and earned as interest. */
export function Allowances() {
  const [year, setYear] = useState<number | null>(null);
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState<number | null>(null);
  const toast = useToast();
  return (
    <Screen title="Allowances" toast={toast}>
      <Loaded query={answer}>
        {(data) => <AllowanceCards answer={data} onYear={setYear} onEdit={setEditing} />}
      </Loaded>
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
    </Screen>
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
        <TaxYearCard year={year} years={years} onChange={onYear} />
      </Beside>
      {summary.limitsKnown ? null : (
        <Notice tone="warning">
          The limits for {taxYearName(year)} are not in the app yet. These are the last known ones.
        </Notice>
      )}
      {notCounted === 0 ? null : (
        <Notice>
          {plural(notCounted, 'account')} {notCounted === 1 ? 'is' : 'are'} in another currency and
          not counted.
        </Notice>
      )}
      <Card id="isa-allowance" title="All ISAs">
        <Meter {...isa} color="var(--color-group-isas)" />
        <Rows>
          <PoundsRow label={leftLabel} amount={isa.left} />
          <PoundsRow label="Paid in" sub={`of ${pounds(isa.limit)}`} amount={isa.used} />
          {isa.accounts
            .filter((a) => a.used > 0)
            .map((a) => (
              <PoundsRow key={a.id} label={a.name} amount={a.used} />
            ))}
        </Rows>
        <OverLimit {...isa} />
      </Card>
      {lifetime === null ? null : (
        <Card id="lifetime-allowance" title="Lifetime ISA">
          <Meter {...lifetime} color="var(--color-group-isas)" />
          <Rows>
            <PoundsRow
              label={leftLabel}
              sub={
                lifetime.left < lifetime.limit - lifetime.used
                  ? 'Held down by your ISA total'
                  : undefined
              }
              amount={lifetime.left}
            />
            <PoundsRow
              label="Paid in"
              sub={`of ${pounds(lifetime.limit)}, also in your ISA total`}
              amount={lifetime.used}
            />
            <PoundsRow label="Bonus on these payments" sub="25%" amount={lifetime.bonusDue} />
            <PoundsRow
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
          <PoundsRow label={leftLabel} sub="From this year's limit" amount={pension.left} />
          <PoundsRow
            label="Paid in"
            sub={`of ${pounds(pension.limit)}${pension.totalGiven ? ', the total you gave' : ''}`}
            amount={pension.used}
          />
          <PoundsRow label="You" amount={pension.own} />
          <PoundsRow label="Employer" amount={pension.employer} />
          <PoundsRow label="Tax relief" amount={pension.relief} />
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
            <PoundsRow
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
            <PoundsRow label="Tax-free interest left" amount={allowance.left} />
          )}
          <PoundsRow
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
            Interest from {plural(notCounted, 'account')} in another currency is not counted, but it
            can be taxed too.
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

/** These rules are in pounds only. */
const PoundsRow = (props: { label: string; sub?: string; amount: number }) => (
  <MoneyRow {...props} currency={ALLOWANCE_CURRENCY} />
);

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
  const answer = useQuery(allowancesQuery(year));
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={`Pensions ${taxYearName(year)}`} busy={busy} onClose={onClose}>
      <Loaded query={answer}>
        {(data) => <YearForm answer={data} onBusy={setBusy} onDone={onDone} />}
      </Loaded>
    </Sheet>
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
            <AmountRow
              id="pension-total"
              label="Total paid in"
              unit={ALLOWANCE_CURRENCY}
              placeholder="Not given"
              value={totalText}
              error={shown(totalError)}
              onChange={setTotalText}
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
            <AmountRow
              id="tapered-limit"
              label="Your lower limit"
              unit={ALLOWANCE_CURRENCY}
              value={limitText}
              error={shown(limitError)}
              onChange={setLimitText}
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
      <SaveRow form={form} />
    </form>
  );
}

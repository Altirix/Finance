import {
  ALLOWANCE_CURRENCY,
  limitsOf,
  taxYearName,
  taxYearOf,
  type AllowanceAnswer,
  type PensionLimitKind,
  type TaxYearChange,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, allowancesQuery } from '../api/queries';
import { useShownYear } from '../app/shown-year';
import { Card, Row, Rows, SelectRow } from '../components/Card';
import { today } from '../components/dates';
import { AmountRow, FieldProblems, problemsOf } from '../components/FieldRow';
import type { SheetProps } from '../components/FieldSheet';
import { Loaded } from '../components/Loaded';
import { Meter } from '../components/Meter';
import { amountToInputText } from '../components/money';
import { Notice } from '../components/Notice';
import { SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { OtherCurrency, pounds, TaxText } from '../components/TaxParts';
import { useEditing } from '../components/useEditing';
import { useSubmit } from '../components/useSubmit';
import { readAmount } from './amount-text';

type Summary = AllowanceAnswer['summary'];

const PARTS = {
  isas: 'All ISAs',
  lifetime: 'Lifetime ISA',
  pensions: 'Pensions',
  interest: 'Interest',
  dividends: 'Dividends',
} as const;
type Part = keyof typeof PARTS;

/** The figures behind one row of the Tax page, for the tax year in the address. */
export function TaxDetail({ part }: { part: Part }) {
  const [year] = useShownYear();
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  const { editing, edit, toast, sheet } = useEditing<number>();
  return (
    <Screen title={PARTS[part]} backTo="/tax" toast={toast}>
      <Loaded query={answer}>
        {(data) => (
          <div className="stack">
            <PartCards part={part} answer={data} onEdit={edit} />
          </div>
        )}
      </Loaded>
      {editing === null ? null : <YearSheet year={editing} {...sheet} />}
    </Screen>
  );
}

interface PartCardsProps {
  part: Part;
  answer: AllowanceAnswer;
  onEdit: (year: number) => void;
}

function PartCards({ part, answer, onEdit }: PartCardsProps) {
  const { summary } = answer;
  const leftLabel = summary.year === taxYearOf(today()) ? 'Left to pay in' : 'Not used';
  if (part === 'isas') return <IsaCard summary={summary} leftLabel={leftLabel} />;
  if (part === 'lifetime') return <LifetimeCard summary={summary} leftLabel={leftLabel} />;
  if (part === 'interest') return <InterestCard answer={answer} />;
  if (part === 'dividends') return <DividendCard answer={answer} />;
  return <PensionCards summary={summary} leftLabel={leftLabel} onEdit={onEdit} />;
}

interface LimitCardProps {
  summary: Summary;
  leftLabel: string;
}

function IsaCard({ summary, leftLabel }: LimitCardProps) {
  const { isa, year } = summary;
  return (
    <Card id="isa-allowance" title={taxYearName(year)}>
      <Meter {...isa} color="var(--color-group-isas)" />
      <Rows>
        <Row label={leftLabel} value={pounds(isa.left)} />
        <Row label="Paid in" sub={`of ${pounds(isa.limit)}`} value={pounds(isa.used)} />
        {isa.accounts
          .filter((a) => a.used > 0)
          .map((a) => (
            <Row key={a.id} label={a.name} value={pounds(a.used)} />
          ))}
      </Rows>
      <OverLimit {...isa} />
    </Card>
  );
}

function LifetimeCard({ summary, leftLabel }: LimitCardProps) {
  const { lifetime, year } = summary;
  if (lifetime === null) return <p className="empty-line">There is no Lifetime ISA here.</p>;
  return (
    <Card id="lifetime-allowance" title={taxYearName(year)}>
      <Meter {...lifetime} color="var(--color-group-isas)" />
      <Rows>
        <Row
          label={leftLabel}
          sub={
            lifetime.left < lifetime.limit - lifetime.used
              ? 'Held down by your ISA total'
              : undefined
          }
          value={pounds(lifetime.left)}
        />
        <Row
          label="Paid in"
          sub={`of ${pounds(lifetime.limit)}, also in your ISA total`}
          value={pounds(lifetime.used)}
        />
        <Row label="Bonus on these payments" sub="25%" value={pounds(lifetime.bonusDue)} />
        <Row
          label="Bonus received this year"
          sub="Not a payment and not growth"
          value={pounds(lifetime.bonusReceived)}
        />
      </Rows>
      <OverLimit {...lifetime} />
    </Card>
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
}: LimitCardProps & { onEdit: (year: number) => void }) {
  const { pension, year } = summary;
  const running = year === taxYearOf(today());
  const missing = pension.carried.some((c) => c.total === null);
  const carries = pension.limitKind !== 'drawn' && pension.carried.length > 0;
  return (
    <>
      <Card id="pension-allowance" title={taxYearName(year)}>
        <Meter {...pension} color="var(--color-group-pensions)" />
        <Rows>
          <Row label={leftLabel} sub="From this year's limit" value={pounds(pension.left)} />
          <Row
            label="Paid in"
            sub={`of ${pounds(pension.limit)}${pension.totalGiven ? ', the total you gave' : ''}`}
            value={pounds(pension.used)}
          />
          <Row label="You" value={pounds(pension.own)} />
          <Row label="Employer" value={pounds(pension.employer)} />
          <Row label="Tax relief" value={pounds(pension.relief)} />
          <Row
            label="Your limit"
            value={LIMIT_NAMES[pension.limitKind]}
            onClick={() => onEdit(year)}
          />
        </Rows>
        {carries ? null : <OverLimit {...pension} />}
      </Card>
      {carries ? (
        <Card id="carried-forward" title="Unused from earlier years">
          <Rows>
            {pension.carried.map((c) => (
              <Row
                key={c.year}
                label={taxYearName(c.year)}
                sub={c.total === null ? 'Not counted yet' : `${pounds(c.total)} paid in that year`}
                value={c.total === null ? 'Add total' : pounds(c.unused)}
                onClick={() => onEdit(c.year)}
              />
            ))}
            <Row
              label={running ? 'Left in total' : 'Not used in total'}
              sub="This year's limit is used first, then the oldest year"
              value={pounds(pension.leftWithCarried)}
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

/** Interest that can be taxed, against the allowance of the person's tax band. */
function InterestCard({ answer }: { answer: AllowanceAnswer }) {
  return (
    <IncomeCard
      id="interest-allowance"
      title={taxYearName(answer.summary.year)}
      kind="interest"
      earned="Interest earned"
      income={answer.interest}
      tax={null}
    >
      Interest in savings, current and general investment accounts. ISAs, pensions and crypto are
      left out. Your band depends on all your income, interest included. With a low income, more of
      your interest can be tax-free.
    </IncomeCard>
  );
}

function DividendCard({ answer }: { answer: AllowanceAnswer }) {
  return (
    <IncomeCard
      id="dividend-allowance"
      title={taxYearName(answer.summary.year)}
      kind="dividends"
      earned="Dividends received"
      income={answer.dividends}
      tax={answer.dividends.tax}
    >
      Dividends outside ISAs and pensions. An accumulation fund keeps its dividends, but they can be
      taxed too. They are not counted here: see the yearly tax certificate of the platform.
    </IncomeCard>
  );
}

type Allowance = AllowanceAnswer['dividends']['allowance'];
type Tax = AllowanceAnswer['dividends']['tax'];

interface IncomeCardProps {
  id: string;
  title: string;
  /** The word for it inside a sentence. */
  kind: 'interest' | 'dividends';
  earned: string;
  income: Pick<AllowanceAnswer['dividends'], 'total' | 'accounts' | 'notCounted'> & {
    /** Null: not known without the tax band. */
    allowance: Allowance | null;
  };
  /** Null when no estimate is made. */
  tax: Tax;
  /** What counts, under the card. */
  children: ReactNode;
}

/** What accounts paid out in a year, against what is free of tax. */
function IncomeCard({ id, title, kind, earned, income, tax, children }: IncomeCardProps) {
  const { total, allowance, accounts, notCounted } = income;
  return (
    <>
      <Card id={id} title={title}>
        {allowance === null ? null : <Meter {...allowance} color="var(--color-group-cash)" />}
        <Rows>
          {allowance === null ? null : (
            <Row label={`Tax-free ${kind} left`} value={pounds(allowance.left)} />
          )}
          <Row
            label={earned}
            sub={allowance === null ? undefined : `of ${pounds(allowance.limit)} tax-free`}
            value={pounds(total)}
          />
          {accounts.map((a) => (
            <Row key={a.id} to={`/accounts/${a.id}`} label={a.name} value={pounds(a.amount)} />
          ))}
        </Rows>
        {allowance === null || total <= allowance.limit ? null : (
          <Notice tone="warning">
            {pounds(total - allowance.limit)} is above your allowance and may be taxed.
            {tax === null ? null : (
              <>
                {' '}
                <TaxText tax={tax} />
              </>
            )}
          </Notice>
        )}
        <OtherCurrency count={notCounted}>
          but what they paid as {kind} can be taxed too
        </OtherCurrency>
      </Card>
      <p className="text-meta">{children}</p>
    </>
  );
}

function OverLimit({ limit, used }: { limit: number; used: number }) {
  if (used <= limit) return null;
  return <Notice tone="warning">{pounds(used - limit)} is above the limit.</Notice>;
}

interface YearSheetProps extends SheetProps {
  year: number;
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
  onDone: (message: string) => void;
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
      onDone('Saved.');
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

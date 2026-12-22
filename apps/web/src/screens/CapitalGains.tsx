import {
  ALLOWANCE_CURRENCY,
  taxYearName,
  type AllowanceAnswer,
  type EarlierLossesChange,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, allowancesQuery } from '../api/queries';
import { useShownYear } from '../app/shown-year';
import { Beside } from '../components/Beside';
import { ActionRow, Card, List, NavRow, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { AmountRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { Loaded } from '../components/Loaded';
import { Meter } from '../components/Meter';
import { amountToInputText } from '../components/money';
import { Figure } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { OtherCurrency, pounds, PoundsRow, TaxBandRow, taxPartsText } from '../components/TaxParts';
import { TaxYearCard } from '../components/TaxYearCard';
import { useToast } from '../components/Toast';
import { useSubmit } from '../components/useSubmit';
import { readAmount } from './amount-text';
import { GainValue, unknownText } from './GainParts';

type Report = AllowanceAnswer['capitalGains'];

/** The capital gains tax report of a tax year: each sale, and what of it can be taxed. */
export function CapitalGains() {
  const [year, setYear] = useShownYear();
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  const toast = useToast();
  return (
    <Screen title="Capital gains report" backTo="/allowances" toast={toast}>
      <Loaded query={answer}>
        {(data) => (
          <ReportView answer={data} onYear={setYear} onSaved={() => toast.show('Saved.')} />
        )}
      </Loaded>
    </Screen>
  );
}

interface ReportViewProps {
  answer: AllowanceAnswer;
  onYear: (year: number) => void;
  onSaved: () => void;
}

function ReportView({ answer, onYear, onSaved }: ReportViewProps) {
  const { years, summary, capitalGains: report } = answer;
  const { year } = summary;
  const [editing, setEditing] = useState(false);
  return (
    <div className="stack">
      <Beside>
        <TaxYearCard year={year} years={years} onChange={onYear}>
          <TaxBandRow key={year} year={year} band={answer.interest.band} />
        </TaxYearCard>
        <TaxCard report={report} onEdit={() => setEditing(true)} />
      </Beside>
      <MustReport report={report} />
      <OtherCurrency count={report.notCounted}>but what they sold can be taxed too</OtherCurrency>
      <Card id="year-gains" title="Gains and losses">
        <Rows>
          <PoundsRow
            label="Sold for"
            sub={unknownText({ unknownSales: report.unknownSales.length })}
            amount={report.proceeds}
          />
          <PoundsRow label="Cost of what was sold" amount={report.costs} />
          <PoundsRow label="Gains" amount={report.gains} />
          <PoundsRow label="Losses" amount={report.losses} />
          <Row label="Gains less losses">
            <GainValue amount={report.gains - report.losses} currency={ALLOWANCE_CURRENCY} />
          </Row>
        </Rows>
      </Card>
      <Sales report={report} year={year} />
      <p className="text-meta">
        Sales outside ISAs and pensions in the accounts here, matched with purchases by HMRC’s
        rules. Fees are already taken off. UK government bonds and most sterling company bonds are
        free of this tax: leave them out if you sold any.
      </p>
      <p className="text-meta">
        The tax is an estimate, not tax advice. A gain can lift part of itself into a higher band. A
        loss counts only once you have reported it to HMRC, at most 4 years after its tax year.
      </p>
      {editing ? (
        <LossesSheet
          year={year}
          earlier={report.earlier}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            onSaved();
          }}
        />
      ) : null}
    </div>
  );
}

/** From the gains of the year to the tax on them. */
function TaxCard({ report, onEdit }: { report: Report; onEdit: () => void }) {
  const { exempt, earlier, taxable, tax, carriedForward } = report;
  return (
    <Card id="year-tax" title="Tax">
      <Meter {...exempt} color="var(--color-group-investments)" />
      <Rows>
        <PoundsRow
          label="Tax-free amount used"
          sub={`of ${pounds(exempt.limit)}`}
          amount={exempt.limit - exempt.left}
        />
        <li>
          <ActionRow
            Icon={null}
            label="Earlier losses"
            sub={`${earlier.given ? 'You gave this' : 'From the sales here'}, ${pounds(earlier.used)} used`}
            value={pounds(earlier.losses)}
            onClick={onEdit}
          />
        </li>
        <PoundsRow label="Taxable gain" amount={taxable} />
        {tax === null ? (
          <Row label="Estimated tax" sub="Choose your tax band to see it">
            <Figure>Not known</Figure>
          </Row>
        ) : (
          <PoundsRow
            label="Estimated tax"
            sub={tax.parts.length === 0 ? undefined : taxPartsText(tax)}
            amount={tax.amount}
          />
        )}
        <PoundsRow label="Losses left for later years" amount={carriedForward} />
      </Rows>
    </Card>
  );
}

function MustReport({ report }: { report: Report }) {
  if (report.mustReport === null) return null;
  return (
    <Notice tone="warning">
      You may have to report this year to HMRC, even if no tax is due:{' '}
      {report.mustReport === 'gains'
        ? 'your gains before losses are above the tax-free amount.'
        : 'you sold for more than the reporting limit.'}
    </Notice>
  );
}

function Sales({ report, year }: { report: Report; year: number }) {
  const { sales, unknownSales } = report;
  if (sales.length + unknownSales.length === 0) {
    return (
      <p className="empty-line">
        Nothing was sold outside ISAs and pensions in {taxYearName(year)}.
      </p>
    );
  }
  const rows = [
    ...sales.map((s) => ({ ...s, gain: s.proceeds - s.cost, costText: `cost ${pounds(s.cost)}` })),
    ...unknownSales.map((s) => ({ ...s, gain: null, costText: 'orders are missing' })),
  ];
  return (
    <List id="year-sales" title="Sales" count={rows.length}>
      <Rows>
        {rows.map((s, i) => (
          <li key={`${s.instrumentId} ${s.date} ${i}`}>
            <NavRow
              to={`/holdings/${s.instrumentId}`}
              Icon={null}
              label={s.name}
              sub={`${dayText(s.date)} · ${s.quantity} sold for ${pounds(s.proceeds)}, ${s.costText}`}
              value={<GainValue amount={s.gain} currency={ALLOWANCE_CURRENCY} />}
            />
          </li>
        ))}
      </Rows>
    </List>
  );
}

interface LossesSheetProps {
  year: number;
  earlier: Report['earlier'];
  onClose: () => void;
  onDone: () => void;
}

/** What the person can bring into a year from before: only they know what they reported. */
function LossesSheet({ year, earlier, onClose, onDone }: LossesSheetProps) {
  const [text, setText] = useState(
    earlier.given ? amountToInputText(earlier.losses, ALLOWANCE_CURRENCY) : '',
  );
  const read = text.trim() === '' ? null : readAmount(text, ALLOWANCE_CURRENCY);
  const error =
    read === null
      ? null
      : (read.error ?? (read.amount < 0 ? 'Enter the loss without a minus' : null));
  const form = useSubmit(problemText, () => {
    if (error !== null) return 'earlier-losses';
    const change: EarlierLossesChange = { amount: read?.amount ?? null };
    return async () => {
      await api.setEarlierLosses(year, change);
      await accountsChanged();
      onDone();
    };
  });
  const shown = form.attempted ? error : null;
  return (
    <Sheet title={`Losses before ${taxYearName(year)}`} busy={form.busy} onClose={onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="losses-given" title="Your figure">
          <Rows>
            <AmountRow
              id="earlier-losses"
              label="Unused losses"
              unit={ALLOWANCE_CURRENCY}
              placeholder="From the sales here"
              value={text}
              error={shown}
              onChange={setText}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([{ id: 'earlier-losses', value: text, error: shown }])}
        />
        <p className="text-meta">
          What you reported to HMRC in earlier years and have not used yet. Leave it empty to work
          it out from the sales here.
        </p>
        <SaveRow form={form} />
      </form>
    </Sheet>
  );
}

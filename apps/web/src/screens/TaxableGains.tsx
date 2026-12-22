import {
  ALLOWANCE_CURRENCY,
  taxYearName,
  type AllowanceAnswer,
  type EarlierLossesChange,
} from '@finance/core';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged } from '../api/queries';
import { Card, List, Row, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { AmountRow, FieldProblems, problemsOf } from '../components/FieldRow';
import type { SheetProps } from '../components/FieldSheet';
import { Meter } from '../components/Meter';
import { amountToInputText } from '../components/money';
import { SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { OtherCurrency, pounds, taxPartsText } from '../components/TaxParts';
import { useSubmit } from '../components/useSubmit';
import { readAmount } from './amount-text';
import { GainValue, MustReport, unknownText } from './GainParts';

type Report = AllowanceAnswer['capitalGains'];

interface TaxableGainsProps {
  answer: AllowanceAnswer;
  onEditLosses: () => void;
}

/** The capital gains tax report of a tax year: each sale, and what of it can be taxed. */
export function TaxableGains({ answer, onEditLosses }: TaxableGainsProps) {
  const { summary, capitalGains: report, dividends } = answer;
  return (
    <>
      <MustReport reason={report.mustReport} />
      <OtherCurrency count={report.notCounted}>but what they sold can be taxed too</OtherCurrency>
      <TaxCard report={report} onEdit={onEditLosses} />
      <Card id="taxable-gains" title="Outside ISAs and pensions">
        <Rows>
          <Row
            label="Sold for"
            sub={unknownText({ unknownSales: report.unknownSales.length })}
            value={pounds(report.proceeds)}
          />
          <Row label="Cost of what was sold" value={pounds(report.costs)} />
          <Row label="Gains" value={pounds(report.gains)} />
          <Row label="Losses" value={pounds(report.losses)} />
          <Row
            label="Gains less losses"
            value={
              <GainValue amount={report.gains - report.losses} currency={ALLOWANCE_CURRENCY} />
            }
          />
          <Row label="Dividends" value={pounds(dividends.total)} />
        </Rows>
      </Card>
      <Sales report={report} year={summary.year} />
    </>
  );
}

/** From the gains of the year to the tax on them. */
function TaxCard({ report, onEdit }: { report: Report; onEdit: () => void }) {
  const { exempt, earlier, taxable, tax, carriedForward } = report;
  return (
    <Card id="year-tax" title="Tax">
      <Meter {...exempt} color="var(--color-group-investments)" />
      <Rows>
        <Row
          label="Tax-free amount used"
          sub={`of ${pounds(exempt.limit)}`}
          value={pounds(exempt.limit - exempt.left)}
        />
        <Row
          label="Earlier losses"
          sub={`${earlier.given ? 'You gave this' : 'From the sales here'}, ${pounds(earlier.used)} used`}
          value={pounds(earlier.losses)}
          onClick={onEdit}
        />
        <Row label="Taxable gain" value={pounds(taxable)} />
        {tax === null ? (
          <Row label="Estimated tax" sub="Choose your tax band to see it" value={'Not known'} />
        ) : (
          <Row
            label="Estimated tax"
            sub={tax.parts.length === 0 ? undefined : taxPartsText(tax)}
            value={pounds(tax.amount)}
          />
        )}
        <Row label="Losses left for later years" value={pounds(carriedForward)} />
      </Rows>
    </Card>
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
          <Row
            key={`${s.instrumentId} ${s.date} ${i}`}
            to={`/holdings/${s.instrumentId}`}
            label={s.name}
            sub={`${dayText(s.date)} · ${s.quantity} sold for ${pounds(s.proceeds)}, ${s.costText}`}
            value={<GainValue amount={s.gain} currency={ALLOWANCE_CURRENCY} />}
          />
        ))}
      </Rows>
    </List>
  );
}

export interface LossesSheetProps extends SheetProps {
  year: number;
  earlier: Report['earlier'];
}

/** What the person can bring into a year from before: only they know what they reported. */
export function LossesSheet({ year, earlier, onClose, onDone }: LossesSheetProps) {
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
      onDone('Saved.');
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

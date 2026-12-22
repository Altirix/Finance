import {
  taxYearEnd,
  taxYearName,
  taxYearOf,
  type AllowanceAnswer,
  type DividendPlace,
  type GainPlace,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { allowancesQuery } from '../api/queries';
import { shownYearPath, useShownYear } from '../app/shown-year';
import { About } from '../components/About';
import { Card, Row, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { Loaded } from '../components/Loaded';
import { Notice } from '../components/Notice';
import { Pickers } from '../components/Picker';
import { Screen } from '../components/Screen';
import { pounds } from '../components/TaxParts';
import { TaxYearPicker } from '../components/TaxYearPicker';
import { listNames } from '../components/words';
import { MustReport, unknownText } from './GainParts';

/*
 * The labels are those of HMRC's return, so each figure can be found there. Box numbers are left
 * out: they move from year to year, and the online return does not show them all.
 */

const DIVIDEND_LABELS: Record<DividendPlace, string> = {
  company: 'Dividends from UK companies',
  fund: 'Other dividends',
  foreign: 'Foreign dividends',
  unknown: 'Dividends to place yourself',
};
const GAIN_TITLES: Record<GainPlace, string> = {
  listed: 'Listed shares and securities',
  crypto: 'Cryptoassets',
  other: 'Other property, assets and gains',
};

/** Names under a figure, so the person can check what is in it. */
const namesText = (names: readonly string[]) => (names.length === 0 ? undefined : listNames(names));

/** One tax year in the words and order of a tax return, to copy from. */
export function TaxReturn() {
  const [year, setYear] = useShownYear();
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  return (
    <Screen title="Tax return figures" backTo="/allowances">
      <Loaded query={answer}>{(data) => <Figures answer={data} onYear={setYear} />}</Loaded>
    </Screen>
  );
}

function Figures({ answer, onYear }: { answer: AllowanceAnswer; onYear: (year: number) => void }) {
  const { interest, dividends, capitalGains: report, taxReturn } = answer;
  const { year } = answer.summary;
  const unknownCost = unknownText({ unknownSales: report.unknownSales.length });
  return (
    <div className="stack">
      <Pickers>
        <TaxYearPicker year={year} years={answer.years} onChange={onYear} />
      </Pickers>
      {year === taxYearOf(today()) ? (
        <Notice>
          {taxYearName(year)} runs until {dayText(taxYearEnd(year))}, so these figures can still
          change.
        </Notice>
      ) : null}
      <MustReport reason={report.mustReport} />
      {interest.notCounted + dividends.notCounted + report.notCounted === 0 ? null : (
        <Notice>
          Accounts in another currency are not counted, but what they paid or sold belongs on your
          return too.
        </Notice>
      )}
      {unknownCost === undefined ? null : (
        <Notice tone="warning">
          {unknownCost}, because orders are missing. Work those out yourself.
        </Notice>
      )}
      <Card id="return-interest" title="Interest">
        <Rows>
          <Row
            label="Untaxed UK interest"
            sub={namesText(interest.accounts.map((a) => a.name))}
            value={pounds(interest.total)}
          />
        </Rows>
      </Card>
      <Card id="return-dividends" title="Dividends">
        <Rows>
          {taxReturn.dividends.length === 0 ? <Row label="Dividends" value={pounds(0)} /> : null}
          {taxReturn.dividends.map(({ place, amount, payers }) => (
            <Row
              key={place}
              label={DIVIDEND_LABELS[place]}
              sub={namesText(payers)}
              value={pounds(amount)}
            />
          ))}
        </Rows>
      </Card>
      {taxReturn.gains.map((part) => (
        <Card key={part.place} id={`return-${part.place}`} title={GAIN_TITLES[part.place]}>
          <Rows>
            <Row label="Number of disposals" value={part.disposals} />
            <Row label="Disposal proceeds" value={pounds(part.proceeds)} />
            <Row label="Allowable costs" value={pounds(part.costs)} />
            <Row label="Gains in the year" sub="Before losses" value={pounds(part.gains)} />
            <Row label="Losses in the year" value={pounds(part.losses)} />
          </Rows>
        </Card>
      ))}
      <Card id="return-losses" title="Capital gains">
        <Rows>
          {taxReturn.gains.length === 0 ? <Row label="Gains" value={pounds(0)} /> : null}
          <Row
            label="Losses used"
            sub="Brought forward from earlier years"
            value={pounds(report.earlier.used)}
          />
          <Row label="Losses to carry forward" value={pounds(report.carriedForward)} />
          <Row
            to={shownYearPath('/allowances/gains', year)}
            label="Capital gains report"
            sub="Each sale, for the computations to send along"
          />
        </Rows>
      </Card>
      <About>
        <p>
          Only accounts here, and nothing from ISAs or pensions. A dividend is placed by the country
          its share or fund is registered in, so check it: one from a UK investment trust goes under
          other dividends, and what a bond fund pays is interest.
        </p>
        <p>
          Add what the app does not know: dividends that an accumulation fund kept, and foreign tax
          taken off. Shares that are not listed, such as on AIM, have a part of their own. Leave out
          UK government bonds.
        </p>
      </About>
    </div>
  );
}

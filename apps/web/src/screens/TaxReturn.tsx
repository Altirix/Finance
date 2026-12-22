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
import { Beside } from '../components/Beside';
import { Card, NavRow, Row, Rows } from '../components/Card';
import { dayText, today } from '../components/dates';
import { Loaded } from '../components/Loaded';
import { Figure } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { PoundsRow } from '../components/TaxParts';
import { TaxYearCard } from '../components/TaxYearCard';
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
      <Beside>
        <TaxYearCard year={year} years={answer.years} onChange={onYear} />
      </Beside>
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
          <PoundsRow
            label="Untaxed UK interest"
            sub={namesText(interest.accounts.map((a) => a.name))}
            amount={interest.total}
          />
        </Rows>
      </Card>
      <Card id="return-dividends" title="Dividends">
        <Rows>
          {taxReturn.dividends.length === 0 ? <PoundsRow label="Dividends" amount={0} /> : null}
          {taxReturn.dividends.map(({ place, amount, payers }) => (
            <PoundsRow
              key={place}
              label={DIVIDEND_LABELS[place]}
              sub={namesText(payers)}
              amount={amount}
            />
          ))}
        </Rows>
      </Card>
      {taxReturn.gains.map((part) => (
        <Card key={part.place} id={`return-${part.place}`} title={GAIN_TITLES[part.place]}>
          <Rows>
            <Row label="Number of disposals">
              <Figure>{part.disposals}</Figure>
            </Row>
            <PoundsRow label="Disposal proceeds" amount={part.proceeds} />
            <PoundsRow label="Allowable costs" amount={part.costs} />
            <PoundsRow label="Gains in the year" sub="Before losses" amount={part.gains} />
            <PoundsRow label="Losses in the year" amount={part.losses} />
          </Rows>
        </Card>
      ))}
      <Card id="return-losses" title="Capital gains">
        <Rows>
          {taxReturn.gains.length === 0 ? <PoundsRow label="Gains" amount={0} /> : null}
          <PoundsRow
            label="Losses used"
            sub="Brought forward from earlier years"
            amount={report.earlier.used}
          />
          <PoundsRow label="Losses to carry forward" amount={report.carriedForward} />
          <li>
            <NavRow
              to={shownYearPath('/allowances/gains', year)}
              Icon={null}
              label="Capital gains report"
              sub="Each sale, for the computations to send along"
            />
          </li>
        </Rows>
      </Card>
      <p className="text-meta">
        Only accounts here, and nothing from ISAs or pensions. A dividend is placed by the country
        its share or fund is registered in, so check it: one from a UK investment trust goes under
        other dividends, and what a bond fund pays is interest.
      </p>
      <p className="text-meta">
        Add what the app does not know: dividends that an accumulation fund kept, and foreign tax
        taken off. Shares that are not listed, such as on AIM, have a part of their own. Leave out
        UK government bonds.
      </p>
    </div>
  );
}

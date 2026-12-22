import { taxYearName, taxYearOf, type AllowanceAnswer } from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { allowancesQuery } from '../api/queries';
import { shownYearPath, useShownYear } from '../app/shown-year';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Row, RowGroup } from '../components/Card';
import { today } from '../components/dates';
import { Loaded } from '../components/Loaded';
import { Notice } from '../components/Notice';
import { Pickers } from '../components/Picker';
import { Screen } from '../components/Screen';
import { LimitRow, pounds, TAX_BAND_TEXT, TaxBandPicker } from '../components/TaxParts';
import { TaxYearPicker, taxYearDays } from '../components/TaxYearPicker';
import { plural } from '../components/words';
import { MustReport } from './GainParts';

/** A tax year in short: the tax so far, and what is still free of it. Each row opens its figures. */
export function Tax() {
  const [year, setYear] = useShownYear();
  const answer = useQuery({ ...allowancesQuery(year), placeholderData: keepPreviousData });
  return (
    <Screen title="Tax">
      <Loaded query={answer}>{(data) => <TaxView answer={data} onYear={setYear} />}</Loaded>
    </Screen>
  );
}

function TaxView({ answer, onYear }: { answer: AllowanceAnswer; onYear: (year: number) => void }) {
  const { years, summary, interest, dividends, capitalGains: gains } = answer;
  const { year, isa, lifetime, pension, notCounted } = summary;
  const running = year === taxYearOf(today());
  const at = (path: string) => shownYearPath(path, year);
  return (
    <div className="stack">
      <Pickers>
        <TaxYearPicker year={year} years={years} onChange={onYear} />
        <TaxBandPicker key={year} year={year} band={interest.band} />
      </Pickers>
      <TaxHero answer={answer} running={running} />
      <MustReport reason={gains.mustReport} />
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
      <RowGroup id="left-to-pay-in" heading={running ? 'Left to pay in' : 'Not paid in'}>
        <LimitRow label="All ISAs" to={at('/tax/isas')} {...isa} group="isas" />
        {lifetime === null ? null : (
          <LimitRow label="Lifetime ISA" to={at('/tax/lifetime')} {...lifetime} group="isas" />
        )}
        <LimitRow label="Pensions" to={at('/tax/pensions')} {...pension} group="pensions" />
      </RowGroup>
      <RowGroup id="left-tax-free" heading="Left tax-free">
        {interest.allowance === null ? (
          <Row
            to={at('/tax/interest')}
            label="Interest"
            sub={`${pounds(interest.total)} earned`}
            value="Not known"
          />
        ) : (
          <LimitRow
            label="Interest"
            to={at('/tax/interest')}
            {...interest.allowance}
            group="cash"
          />
        )}
        <LimitRow
          label="Dividends"
          to={at('/tax/dividends')}
          {...dividends.allowance}
          group="cash"
        />
        <LimitRow
          label="Capital gains"
          to={at('/holdings/gains')}
          {...gains.exempt}
          group="investments"
        />
      </RowGroup>
      <RowGroup id="for-hmrc" heading="For HMRC">
        <Row
          to={at('/tax/return')}
          label="Tax return figures"
          sub="In the words and order of the return"
        />
      </RowGroup>
      <About>
        <p>
          {taxYearDays(year)}. {TAX_BAND_TEXT}
        </p>
        <p>
          The tax is on dividends and gains outside ISAs and pensions, as far as they are above what
          is free of tax. Tax on interest is not in it. It is an estimate, not tax advice.
        </p>
      </About>
    </div>
  );
}

/** The estimate of the tax on dividends and gains, or what is needed to make one. */
function TaxHero({ answer, running }: { answer: AllowanceAnswer; running: boolean }) {
  const { interest, dividends, capitalGains } = answer;
  const known = dividends.tax !== null && capitalGains.tax !== null;
  const above =
    interest.allowance === null ? 0 : Math.max(0, interest.total - interest.allowance.limit);
  return (
    <AmountHero
      label={running ? 'Estimated tax so far' : 'Estimated tax'}
      sub={
        !known
          ? 'Choose your tax band to see it'
          : above === 0
            ? 'On dividends and gains'
            : `On dividends and gains. ${pounds(above)} of interest may be taxed too.`
      }
    >
      {dividends.tax === null || capitalGains.tax === null ? undefined : (
        <Money text={pounds(dividends.tax.amount + capitalGains.tax.amount)} />
      )}
    </AmountHero>
  );
}

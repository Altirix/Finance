import {
  accountTypeLabel,
  HOME_CURRENCY,
  institutionName,
  publishedFee,
  type FeesAnswer,
  type FundCost,
} from '@finance/core';
import { useState } from 'react';
import { api } from '../api/client';
import { feesChanged } from '../api/queries';
import { FieldSheet, type SheetField, type SheetProps } from '../components/FieldSheet';
import { amountToInputText } from '../components/money';
import { readPounds, readRate } from './amount-text';

const toText = (amount: number) => (amount === 0 ? '' : amountToInputText(amount, HOME_CURRENCY));
/** Funds and platforms give rates such as 0.055%. */
const RATE_PLACES = 3;

/** What a platform or pension charges in a year. */
export function AccountFeeSheet({
  account,
  ...sheet
}: SheetProps & { account: FeesAnswer['accounts'][number] }) {
  const { id, name, fee, institution, type } = account;
  const [rateText, setRate] = useState(fee?.rate ?? '');
  const [mostText, setMost] = useState(fee?.most == null ? '' : toText(fee.most));
  const [fixedText, setFixed] = useState(fee === null ? '' : toText(fee.fixed));
  const rate = readRate(rateText, RATE_PLACES);
  const most = readPounds(mostText, true);
  const fixed = readPounds(fixedText, true);
  const hasPublished = publishedFee(institution, type) !== null;
  const fields: SheetField[] = [
    {
      id: 'fee-rate',
      label: 'Rate',
      sub: 'A year, of the value',
      unit: '%',
      value: rateText,
      error: rate.error,
      onChange: setRate,
    },
    {
      id: 'fee-most',
      label: 'At most',
      sub: 'A year, when there is a limit',
      unit: HOME_CURRENCY,
      placeholder: 'No limit',
      value: mostText,
      error: most.error,
      onChange: setMost,
    },
    {
      id: 'fee-fixed',
      label: 'Fixed fee',
      sub: 'A year, on top of the rate',
      unit: HOME_CURRENCY,
      placeholder: 'None',
      value: fixedText,
      error: fixed.error,
      onChange: setFixed,
    },
  ];
  return (
    <FieldSheet
      {...sheet}
      saved="Fee saved."
      changed={feesChanged}
      title="Yearly fee"
      cards={[{ title: name, fields }]}
      save={() =>
        api.setAccountFee(id, {
          rate: rate.rate ?? '0',
          most: mostText.trim() === '' ? null : most.amount,
          fixed: fixed.amount ?? 0,
        })
      }
      clear={
        fee === null
          ? null
          : {
              words: hasPublished ? 'Use the published fee' : 'Remove this fee',
              run: () => api.setAccountFee(id, null),
            }
      }
    >
      {hasPublished
        ? `Finance uses what ${institutionName(institution)} publishes for a ${accountTypeLabel(type)}. Type a fee here only if yours is different.`
        : 'It is on the fees page of the provider. A workplace pension often has one yearly charge for everything, on your yearly statement.'}
    </FieldSheet>
  );
}

/** What a fund takes in a year. It counts in every account that holds the fund. */
export function FundChargeSheet({ fund, ...sheet }: SheetProps & { fund: FundCost }) {
  const { instrumentId, name, charge } = fund;
  const [text, setText] = useState(charge ?? '');
  const read = readRate(text, RATE_PLACES);
  return (
    <FieldSheet
      {...sheet}
      saved="Fee saved."
      changed={feesChanged}
      title="Fund charge"
      cards={[
        {
          title: name,
          fields: [
            {
              id: 'fund-charge',
              label: 'Ongoing charge',
              sub: 'A year',
              unit: '%',
              value: text,
              error: read.error,
              onChange: setText,
            },
          ],
        },
      ]}
      save={() => api.setFundCharge(instrumentId, read.rate)}
      clear={
        charge === null
          ? null
          : { words: 'Remove this charge', run: () => api.setFundCharge(instrumentId, null) }
      }
    >
      Look for the ongoing charge, OCF or TER on the fund&apos;s factsheet, or on its page at your
      platform.
    </FieldSheet>
  );
}

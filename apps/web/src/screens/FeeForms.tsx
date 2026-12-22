import {
  accountTypeLabel,
  HOME_CURRENCY,
  institutionName,
  publishedFee,
  type FeesAnswer,
  type FundCost,
} from '@finance/core';
import { useState, type ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { feesChanged } from '../api/queries';
import { Card, Rows } from '../components/Card';
import { AmountRow, FieldProblems, problemsOf } from '../components/FieldRow';
import { amountToInputText } from '../components/money';
import { SaveRow } from '../components/SaveRow';
import { Sheet } from '../components/Sheet';
import { useSubmit } from '../components/useSubmit';
import { readPounds, readRate } from './amount-text';

interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

interface FeeField {
  id: string;
  label: string;
  sub?: string;
  unit: string;
  placeholder?: string;
  value: string;
  error: string | null;
  onChange: (text: string) => void;
}

interface FeeSheetProps extends SheetProps {
  title: string;
  heading: string;
  fields: readonly FeeField[];
  /** Stores what was typed. Called only when no field has an error. */
  save: () => Promise<unknown>;
  /** Takes back what was typed before; null when there is nothing to take back. */
  clear: { words: string; run: () => Promise<unknown> } | null;
  /** Where to find the figures. */
  children: ReactNode;
}

function FeeSheet({ title, heading, fields, save, clear, children, ...sheet }: FeeSheetProps) {
  const finish = async (change: Promise<unknown>) => {
    await change;
    await feesChanged();
    sheet.onDone('Fee saved.');
  };
  const form = useSubmit(problemText, () => {
    const wrong = fields.find((f) => f.error !== null);
    return wrong === undefined ? () => finish(save()) : wrong.id;
  });
  const shown = fields.map((f) => ({ ...f, error: form.attempted ? f.error : null }));
  return (
    <Sheet title={title} busy={form.busy} onClose={sheet.onClose}>
      <form noValidate className="stack" onSubmit={form.onSubmit}>
        <Card id="fee-fields" title={heading}>
          <Rows>
            {shown.map((field) => (
              <AmountRow key={field.id} {...field} />
            ))}
          </Rows>
        </Card>
        <FieldProblems problems={problemsOf(shown)} />
        <p className="text-meta">{children}</p>
        <SaveRow form={form} />
        {clear === null ? null : (
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={form.busy}
            onClick={() => form.run(() => finish(clear.run()))}
          >
            {clear.words}
          </button>
        )}
      </form>
    </Sheet>
  );
}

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
  const fields: FeeField[] = [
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
    <FeeSheet
      {...sheet}
      title="Yearly fee"
      heading={name}
      fields={fields}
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
    </FeeSheet>
  );
}

/** What a fund takes in a year. It counts in every account that holds the fund. */
export function FundChargeSheet({ fund, ...sheet }: SheetProps & { fund: FundCost }) {
  const { instrumentId, name, charge } = fund;
  const [text, setText] = useState(charge ?? '');
  const read = readRate(text, RATE_PLACES);
  return (
    <FeeSheet
      {...sheet}
      title="Fund charge"
      heading={name}
      fields={[
        {
          id: 'fund-charge',
          label: 'Ongoing charge',
          sub: 'A year',
          unit: '%',
          value: text,
          error: read.error,
          onChange: setText,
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
    </FeeSheet>
  );
}

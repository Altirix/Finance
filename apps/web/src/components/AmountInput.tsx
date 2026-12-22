import { FieldBlock } from './FieldBlock';
import { cleanAmountText, currencySymbol } from './money';
import { SumField } from './SumField';
import '../styles/money-field.css';
import '../styles/money-hero.css';

interface AmountInputProps {
  id: string;
  label: string;
  currency: string;
  value: string;
  error: string | null;
  autoFocus?: boolean;
  onChange: (text: string) => void;
  onBlur?: () => void;
}

/**
 * The big typed amount at the top of a form: caps label, symbol, then the digits over a line. It
 * takes a sum such as "12.50+8" (SumField).
 */
export function AmountInput(props: AmountInputProps) {
  return (
    <div className="amount-hero money-hero">
      <FieldBlock
        id={props.id}
        label={props.label}
        error={props.error}
        ask={{ value: props.value, text: '0.00' }}
      >
        {(aria) => (
          <SumField
            className="money-field"
            value={props.value}
            currency={props.currency}
            onChange={(text) => props.onChange(cleanAmountText(text))}
            onBlur={props.onBlur}
          >
            {(input, ref) => (
              <>
                <span className="money-field__prefix" aria-hidden="true">
                  {currencySymbol(props.currency)}
                </span>
                <input
                  {...input}
                  ref={ref}
                  id={props.id}
                  name={props.id}
                  className="input money-field__input"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  autoFocus={props.autoFocus}
                  {...aria}
                />
              </>
            )}
          </SumField>
        )}
      </FieldBlock>
    </div>
  );
}

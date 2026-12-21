import { FieldBlock } from './FieldBlock';
import { currencySymbol } from './money';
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

/** The big typed amount at the top of a form: caps label, symbol, then the digits over a line. */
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
          <div className="money-field">
            <span className="money-field__prefix" aria-hidden="true">
              {currencySymbol(props.currency)}
            </span>
            <input
              id={props.id}
              name={props.id}
              className="input money-field__input"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              autoFocus={props.autoFocus}
              value={props.value}
              onChange={(event) => props.onChange(event.target.value)}
              onBlur={props.onBlur}
              {...aria}
            />
          </div>
        )}
      </FieldBlock>
    </div>
  );
}

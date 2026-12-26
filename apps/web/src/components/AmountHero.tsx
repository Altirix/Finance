import type { ReactNode } from 'react';
import '../styles/money-hero.css';
import { toggleAmounts, useAmountsHidden } from './hidden-amounts';
import { EyeIcon, EyeOffIcon } from './icons';

/*
 * The big amount of a screen: a mono caps label, the amount at one size, then an optional muted
 * line. The eye after the label hides every amount of the app, or shows them again. The typed amounts (AmountInput) share its sizes through money-hero.css.
 */

/** "−£ 16.00" as the sign and symbol, then the digits, so the hero can colour them apart. */
export function Money({ text }: { text: string }) {
  const digitsAt = text.search(/[\d•]/);
  if (digitsAt <= 0) return <>{text}</>;
  return (
    <>
      <span className="amount-hero__sign">{text.slice(0, digitsAt)}</span>
      {text.slice(digitsAt)}
    </>
  );
}

interface AmountHeroProps {
  label: ReactNode;
  /** Green for a gain, red for a loss. */
  tone?: 'gain' | 'loss';
  /** The muted line under the amount. */
  sub?: ReactNode;
  /** A round button beside the amount. */
  action?: ReactNode;
  /** The amount, usually `<Money />`; none while there is nothing to show yet. */
  children?: ReactNode;
}

export function AmountHero({ label, tone, sub, action, children }: AmountHeroProps) {
  const amount = children === undefined ? null : <p className="amount-hero__amount">{children}</p>;
  return (
    <div className="amount-hero-text" data-tone={tone}>
      <div className="amount-hero__head">
        <p className="amount-hero__label">{label}</p>
        {amount === null ? null : <HideAmounts />}
      </div>
      {action === undefined ? (
        amount
      ) : (
        <div className="amount-hero__line">
          {amount}
          {action}
        </div>
      )}
      {sub === undefined ? null : <p className="amount-hero__sub">{sub}</p>}
    </div>
  );
}

function HideAmounts() {
  const hidden = useAmountsHidden();
  const Eye = hidden ? EyeOffIcon : EyeIcon;
  return (
    <button
      type="button"
      className="icon-button amount-hero__eye"
      aria-label={hidden ? 'Show amounts' : 'Hide amounts'}
      onClick={toggleAmounts}
    >
      <Eye className="icon icon-button__icon" />
    </button>
  );
}

import type { ReactNode } from 'react';
import '../styles/money-hero.css';

/*
 * The big amount of a screen: a mono caps label, the amount at one size, then an optional muted
 * line. The typed amounts (AmountInput) share its sizes through money-hero.css.
 */

/** "−£ 16.00" as the sign and symbol, then the digits, so the hero can colour them apart. */
export function Money({ text }: { text: string }) {
  const digitsAt = text.search(/\d/);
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
  return (
    <div className="amount-hero-text" data-tone={tone}>
      <p className="amount-hero__label">{label}</p>
      {children === undefined ? null : action === undefined ? (
        <p className="amount-hero__amount">{children}</p>
      ) : (
        <div className="amount-hero__line">
          <p className="amount-hero__amount">{children}</p>
          {action}
        </div>
      )}
      {sub === undefined ? null : <p className="amount-hero__sub">{sub}</p>}
    </div>
  );
}

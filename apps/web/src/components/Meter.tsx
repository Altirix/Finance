import '../styles/allowance-bar.css';

export interface MeterProps {
  limit: number;
  used: number;
  /** A colour token, such as `var(--color-group-isas)`. */
  color: string;
}

/**
 * How much of a limit is used. The bar only repeats the rows under it, so it is hidden from
 * screen readers: always write the amounts too.
 */
export function Meter({ limit, used, color }: MeterProps) {
  const percent = limit === 0 ? 0 : Math.min(100, (used / limit) * 100);
  return (
    <span className="allowance-bar" aria-hidden="true">
      <span className="allowance-bar__used" style={{ width: `${percent}%`, color }} />
    </span>
  );
}

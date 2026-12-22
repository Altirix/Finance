import '../styles/share-bar.css';

export interface SharePart {
  id: string;
  name: string;
  /** The width of the part. One of zero is only named in the list. */
  amount: number;
  /** Whole percent (sharesOf in @finance/core). */
  share: number;
  /** The amount as text, shown when the pointer rests on the part. */
  amountText: string;
  /** A CSS colour that belongs to this part, whatever else is in the bar. */
  color: string;
}

/** "33%", or "<1%" for a part too small to round up. */
export const shareText = (share: number): string => (share === 0 ? '<1%' : `${share}%`);

interface ShareBarProps {
  label: string;
  parts: readonly SharePart[];
  /** Each part on its own line, with its amount. */
  amounts?: boolean;
}

/** One whole split into its parts: a thin bar, then each part's name and percentage. */
export function ShareBar({ label, parts, amounts = false }: ShareBarProps) {
  const drawn = parts.filter((part) => part.amount > 0);
  return (
    <div className="share-bar">
      <div className="share-bar__track" aria-hidden="true">
        {drawn.map((part) => (
          <span
            key={part.id}
            className="share-bar__part"
            title={`${part.name}: ${part.amountText}, ${shareText(part.share)}`}
            style={{ flexGrow: part.amount, color: part.color }}
          />
        ))}
      </div>
      <ul
        className={amounts ? 'share-bar__legend share-bar__legend--lines' : 'share-bar__legend'}
        aria-label={label}
      >
        {parts.map((part) => (
          <li key={part.id} className="share-bar__item">
            <span className="share-bar__name">
              <span className="share-bar__mark" aria-hidden="true" style={{ color: part.color }} />
              {part.name}
            </span>{' '}
            {amounts ? <span className="share-bar__amount">{part.amountText} </span> : null}
            <span className="share-bar__share">
              {part.amount === 0 ? '0%' : shareText(part.share)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

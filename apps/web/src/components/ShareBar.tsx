import '../styles/share-bar.css';

export interface SharePart {
  id: string;
  name: string;
  /** Above zero: it sets the width of the part. */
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

/** One whole split into its parts: a thin bar, then each part's name and percentage. */
export function ShareBar({ label, parts }: { label: string; parts: readonly SharePart[] }) {
  return (
    <div className="share-bar">
      <div className="share-bar__track" aria-hidden="true">
        {parts.map((part) => (
          <span
            key={part.id}
            className="share-bar__part"
            title={`${part.name}: ${part.amountText}, ${shareText(part.share)}`}
            style={{ flexGrow: part.amount, color: part.color }}
          />
        ))}
      </div>
      <ul className="share-bar__legend" aria-label={label}>
        {parts.map((part) => (
          <li key={part.id} className="share-bar__item">
            <span className="share-bar__mark" aria-hidden="true" style={{ color: part.color }} />
            {part.name} <span className="share-bar__share">{shareText(part.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

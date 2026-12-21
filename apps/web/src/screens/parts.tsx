import { problemText } from '../api/client';
import { Notice } from '../components/Notice';

/** In place of a screen whose data could not be read. */
export function LoadProblem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="stack">
      <Notice tone="error" role="alert">
        {problemText(error)}
      </Notice>
      <button type="button" className="button button--secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/** Grey rows while a screen reads its data for the first time. */
export function Skeleton() {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      <div className="skeleton__row skeleton__row--title" />
      <div className="skeleton__row skeleton__row--card" />
      <div className="skeleton__row skeleton__row--card" />
    </div>
  );
}

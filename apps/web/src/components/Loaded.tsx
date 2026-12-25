import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { isGone, loadProblemText } from '../api/client';
import { Notice } from './Notice';

interface LoadedProps<T> {
  query: Pick<UseQueryResult<T>, 'data' | 'isError' | 'error' | 'refetch'>;
  children: (data: T) => ReactNode;
}

/**
 * What a query read, once it is there: grey rows until then, or what went wrong with a way to try
 * again. Data that is already here stays on screen when a later read fails. For two queries, put
 * one inside the other.
 */
export function Loaded<T>({ query, children }: LoadedProps<T>) {
  if (query.data !== undefined) return children(query.data);
  if (query.isError) return <LoadProblem query={query} />;
  return <Skeleton />;
}

/** In place of what could not be read. What is gone stays gone, so there is no second try. */
export function LoadProblem({ query }: { query: { error: unknown; refetch: () => unknown } }) {
  return (
    <div className="stack">
      <Notice tone="error" role="alert">
        {loadProblemText(query.error)}
      </Notice>
      {isGone(query.error) ? null : (
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void query.refetch()}
        >
          Try again
        </button>
      )}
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

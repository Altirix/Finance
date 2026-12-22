import type { Connection } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, connectionProblemText, problemText } from '../api/client';
import { accountsChanged, connectionsChanged, connectionsQuery } from '../api/queries';
import { Link } from '../app/router';
import { RefreshIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { useTask } from '../components/useTask';

/*
 * The refresh button beside a value, the same for the total and for one account. Connected accounts
 * are read; for those kept by hand the screen opens the place to type a value.
 */

/** Asks for the accounts again when a read brought new values. `onEnd`: the last read ended well. */
export function useReadsFollowed(
  connections: readonly Connection[] | undefined,
  onEnd?: () => void,
): void {
  const stamp = connections
    ?.map((c) => [c.id, c.reading, c.lastReadAt, c.problem].join(' '))
    .join('\n');
  const seen = useRef(stamp);
  useEffect(() => {
    const before = seen.current;
    seen.current = stamp;
    if (before === undefined || connections === undefined || before === stamp) return;
    void accountsChanged();
    if (connections.every((c) => !c.reading && c.problem === null)) onEnd?.();
  });
}

interface Refresh {
  /** Those that can be read now. */
  connections: readonly Connection[];
  busy: boolean;
  problem: string | null;
  /** Reads what is connected, then does `after`. */
  start: (after?: () => Promise<void> | void) => void;
}

/** Every connection, or only the one that reads `accountId`. `say` shows that a read is done. */
export function useRefresh(say: (message: string) => void, accountId?: string): Refresh {
  const { data } = useQuery(connectionsQuery);
  const task = useTask(problemText);
  const mine = data?.connections.filter(
    (c) => accountId === undefined || c.accounts.some((a) => a.id === accountId),
  );
  useReadsFollowed(mine, () => say('Everything is up to date.'));
  // Without the server's key nothing can be read.
  const connections = data?.ready === true ? (mine ?? []) : [];
  return {
    connections,
    busy: task.busy,
    problem: task.problem,
    start: (after) =>
      task.run(async () => {
        const idle = connections.filter((c) => !c.reading);
        await Promise.all(idle.map((c) => api.readConnection(c.id)));
        if (idle.length > 0) await connectionsChanged();
        await after?.();
      }),
  };
}

interface RefreshButtonProps {
  refresh: Refresh;
  label: string;
  /** Opens the place to type a value. None when every account is read. */
  onType?: (() => Promise<void> | void) | undefined;
}

export function RefreshButton({ refresh, label, onType }: RefreshButtonProps) {
  const reading = refresh.connections.some((c) => c.reading);
  if (refresh.connections.length === 0 && onType === undefined) return null;
  return (
    <button
      type="button"
      className="icon-button icon-button--framed"
      aria-label={reading && onType === undefined ? 'Reading now' : label}
      // The first read of a long history is slow: typing stays within reach meanwhile.
      disabled={refresh.busy || (reading && onType === undefined)}
      onClick={() => refresh.start(onType)}
    >
      <RefreshIcon
        className={`icon icon-button__icon${reading ? ' icon-button__icon--busy' : ''}`}
      />
    </button>
  );
}

/** Under the value: why a refresh did not start, and the connections whose last read failed. */
export function RefreshProblems({ refresh }: { refresh: Refresh }) {
  return (
    <>
      <Notice tone="error" role="alert">
        {refresh.problem}
      </Notice>
      {refresh.connections.map((c) =>
        c.reading || c.problem === null ? null : (
          <Notice key={c.id} tone="error">
            <Link to={`/more/connections/${c.id}`}>{c.name}</Link>:{' '}
            {connectionProblemText(c.problem)}
          </Notice>
        ),
      )}
    </>
  );
}

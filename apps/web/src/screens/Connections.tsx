import type { Connection } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { connectionProblemText } from '../api/client';
import { connectionsQuery } from '../api/queries';
import { Link } from '../app/router';
import { LinkRow, List, Rows } from '../components/Card';
import { timeText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { LinkIcon, PlusIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { LoadProblem, Skeleton } from './parts';

export function Connections() {
  const titleId = useTitleId();
  const list = useQuery(connectionsQuery);
  const toast = useToast();
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Connections" backTo="/more" />
      {list.data !== undefined ? (
        <ConnectionRows ready={list.data.ready} connections={list.data.connections} />
      ) : list.isError ? (
        <LoadProblem error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

const addConnection = (
  <Link to="/more/connections/new" className="button">
    <PlusIcon className="icon" />
    Add connection
  </Link>
);

/** The line under a connection's name: what it does now, what is wrong, or when it was read. */
export function statusText(connection: Connection): string {
  if (connection.reading) return 'Reading now';
  if (connection.problem !== null) return connectionProblemText(connection.problem);
  return connection.lastReadAt === null
    ? 'Not read yet'
    : `Read ${timeText(connection.lastReadAt)}`;
}

/** Shown while the server cannot store keys. */
export function NotReady() {
  return (
    <Notice tone="warning">
      Connections are off until the server has CREDENTIALS_KEY, which encrypts your keys. The README
      says how to make one.
    </Notice>
  );
}

function ConnectionRows(props: { ready: boolean; connections: readonly Connection[] }) {
  const { ready, connections } = props;
  if (connections.length === 0) {
    return (
      <div className="stack">
        {ready ? null : <NotReady />}
        <EmptyState
          icon={<LinkIcon />}
          title="No connections yet"
          text="Connect a provider with a view-only key, and Finance reads your accounts every day."
          action={ready ? addConnection : undefined}
        />
      </div>
    );
  }
  return (
    <div className="stack">
      {ready ? <MainActions grow>{addConnection}</MainActions> : <NotReady />}
      <List id="connections" title="Read every day">
        <Rows>
          {connections.map((c) => (
            <LinkRow
              key={c.id}
              to={`/more/connections/${c.id}`}
              label={c.name}
              sub={statusText(c)}
            />
          ))}
        </Rows>
      </List>
    </div>
  );
}

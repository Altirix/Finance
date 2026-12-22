import type { Connection } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, connectionProblemText, problemText } from '../api/client';
import { accountsChanged, connectionsChanged, connectionsQuery } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { ActionRow, LinkRow, List, NavRow, RowGroup, Rows } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { timeText } from '../components/dates';
import { EditIcon, PlusIcon, RefreshIcon, TrashIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { useTask } from '../components/useTask';
import { LoadProblem, Skeleton } from './parts';

const addedText = (added: number): string =>
  added === 0
    ? 'There are no new accounts.'
    : added === 1
      ? '1 account was added.'
      : `${added} accounts were added.`;

export function ConnectionPage() {
  const titleId = useTitleId();
  const { connectionId = '' } = useParams<'connectionId'>();
  const list = useQuery(connectionsQuery);
  const connection = list.data?.connections.find((c) => c.id === connectionId);
  const connector = list.data?.connectors.find((c) => c.id === connection?.connector);
  const toast = useToast();
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title={connection?.name ?? 'Connection'} backTo="/more/connections" />
      {connection !== undefined ? (
        <ConnectionView
          connection={connection}
          manyAccounts={connector?.manyAccounts === true}
          say={toast.show}
        />
      ) : list.isError ? (
        <LoadProblem error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data !== undefined ? (
        <Notice>This connection no longer exists.</Notice>
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

function ConnectionView(props: {
  connection: Connection;
  manyAccounts: boolean;
  say: (message: string) => void;
}) {
  const { connection, manyAccounts, say } = props;
  const { id, name, accounts, reading, problem, lastReadAt } = connection;
  const navigate = useNavigate();
  const update = useTask(problemText);
  const look = useTask(problemText);
  const [removing, setRemoving] = useState(false);

  // The end of a read brought new values: the accounts are asked for again.
  const wasReading = useRef(reading);
  useEffect(() => {
    if (wasReading.current && !reading) void accountsChanged();
    wasReading.current = reading;
  }, [reading]);

  return (
    <div className="stack">
      {reading ? (
        <Notice role="status">
          Reading now. The first read of a long history can take up to an hour. You can leave this
          page.
        </Notice>
      ) : problem !== null ? (
        <Notice tone="error">{connectionProblemText(problem)}</Notice>
      ) : null}
      <MainActions grow>
        <button
          type="button"
          className="button"
          disabled={reading || update.busy}
          onClick={() =>
            update.run(async () => {
              await api.readConnection(id);
              await connectionsChanged();
            })
          }
        >
          <RefreshIcon className="icon" />
          {reading ? 'Reading' : 'Update now'}
        </button>
      </MainActions>
      <Notice tone="error" role="alert">
        {update.problem ?? look.problem}
      </Notice>
      <List
        id="accounts"
        title="Accounts"
        count={lastReadAt === null ? undefined : `read ${timeText(lastReadAt)}`}
      >
        <Rows>
          {accounts.map((account) => (
            <LinkRow key={account.id} to={`/accounts/${account.id}`} label={account.name} />
          ))}
        </Rows>
      </List>
      <RowGroup id="manage" heading="Manage">
        {manyAccounts ? (
          <li>
            <ActionRow
              Icon={PlusIcon}
              End={null}
              label={look.busy ? 'Looking for accounts' : 'Add new accounts'}
              sub="Also brings back one that you deleted here"
              disabled={look.busy || reading}
              onClick={() =>
                look.run(async () => {
                  const added = await api.addNewAccounts(id);
                  await Promise.all([connectionsChanged(), accountsChanged()]);
                  say(addedText(added));
                })
              }
            />
          </li>
        ) : null}
        <li>
          <NavRow to={`/more/connections/${id}/edit`} Icon={EditIcon} label="Replace the key" />
        </li>
        <li>
          <ActionRow
            Icon={TrashIcon}
            End={null}
            danger
            label="Disconnect"
            onClick={() => setRemoving(true)}
          />
        </li>
      </RowGroup>
      {removing ? (
        <ConfirmSheet
          portal
          title="Disconnect?"
          closeLabel="Keep the connection"
          name={name}
          yes="Disconnect"
          failed="It was not disconnected. Try again."
          onClose={() => setRemoving(false)}
          onYes={async () => {
            await api.disconnect(id);
            await navigate('/more/connections', {
              replace: true,
              state: { notice: `${name} was disconnected.` },
            });
            await connectionsChanged();
          }}
        >
          <p>
            Finance deletes the key and stops reading. The accounts stay, with everything read so
            far. Delete the key at the provider too.
          </p>
        </ConfirmSheet>
      ) : null}
    </div>
  );
}

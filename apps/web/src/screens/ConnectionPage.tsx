import type { Connection, ConnectorInfo } from '@finance/core';
import { useState } from 'react';
import { api, connectionProblemText, problemText } from '../api/client';
import { goTo } from '../api/leave';
import { accountsChanged, connectionsChanged } from '../api/queries';
import { useNavigate } from '../app/router';
import { List, Row, RowGroup, Rows } from '../components/Card';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { timeText } from '../components/dates';
import { EditIcon, PlusIcon, RefreshIcon, TrashIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { MainActions } from '../components/MainActions';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { useTask } from '../components/useTask';
import { plural } from '../components/words';
import { newConnectionPath } from './ConnectionForm';
import { useReadsFollowed } from './RefreshParts';
import { replaceText, useConnection } from './useConnection';

const addedText = (added: number): string =>
  added === 0
    ? 'There are no new accounts.'
    : `${plural(added, 'account')} ${added === 1 ? 'was' : 'were'} added.`;

export function ConnectionPage() {
  const { list, connection, connector } = useConnection();
  const toast = useToast();
  useReadsFollowed(list.data?.connections);
  return (
    <Screen title={connection?.name ?? 'Connection'} backTo="/more/connections" toast={toast}>
      <Loaded query={list}>
        {() =>
          connection === undefined ? (
            <Notice>This connection no longer exists.</Notice>
          ) : (
            <ConnectionView connection={connection} connector={connector} say={toast.show} />
          )
        }
      </Loaded>
    </Screen>
  );
}

function ConnectionView(props: {
  connection: Connection;
  connector: ConnectorInfo | undefined;
  say: (message: string) => void;
}) {
  const { connection, connector, say } = props;
  const { id, name, accounts, reading, problem, lastReadAt } = connection;
  const navigate = useNavigate();
  const update = useTask(problemText);
  const look = useTask(problemText);
  const leave = useTask(problemText);
  const [removing, setRemoving] = useState(false);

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
        {update.problem ?? look.problem ?? leave.problem}
      </Notice>
      <List
        id="accounts"
        title="Accounts"
        count={lastReadAt === null ? undefined : `read ${timeText(lastReadAt)}`}
      >
        <Rows>
          {accounts.map((account) => (
            <Row key={account.id} to={`/accounts/${account.id}`} label={account.name} />
          ))}
        </Rows>
      </List>
      <RowGroup id="manage" heading="Manage">
        {connector?.manyAccounts === true ? (
          <Row
            Icon={PlusIcon}
            here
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
        ) : null}
        {connector?.keyPerAccount === true ? (
          <Row
            to={newConnectionPath({ provider: connector.id })}
            Icon={PlusIcon}
            label="Add another account"
            sub={`Each ${connector.name} account needs its own key`}
          />
        ) : null}
        {connector?.signIn === true ? (
          <Row
            Icon={EditIcon}
            label="Sign in again"
            disabled={leave.busy}
            onClick={() =>
              leave.run(async () => {
                const step = await api.signInAgain(id);
                if ('url' in step) goTo(step.url);
                else return 'The provider no longer lists this bank.';
              })
            }
          />
        ) : (
          <Row to={`/more/connections/${id}/edit`} Icon={EditIcon} label={replaceText(connector)} />
        )}
        <Row Icon={TrashIcon} here danger label="Disconnect" onClick={() => setRemoving(true)} />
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
            {connector?.keyless === true
              ? 'Finance deletes the addresses and stops reading. The account stays, with everything read so far.'
              : 'Finance deletes the key and stops reading. The accounts stay, with everything read so far. Delete the key at the provider too.'}
          </p>
        </ConfirmSheet>
      ) : null}
    </div>
  );
}

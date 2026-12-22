import {
  ACCOUNT_TYPES,
  accountTypeLabel,
  MAX_ACCOUNT_NAME,
  type Account,
  type AccountType,
  type ConnectionList,
  type ConnectorInfo,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api, problemText } from '../api/client';
import { accountsQuery, connectionsChanged, connectionsQuery } from '../api/queries';
import { useNavigate, useParams } from '../app/router';
import { navigateUp } from '../app/up';
import { Card, Rows, SelectRow } from '../components/Card';
import { FieldRow } from '../components/FieldRow';
import { Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { useSubmit, type Submit } from '../components/useSubmit';
import { NotReady } from './Connections';
import { LoadProblem, Skeleton } from './parts';
import '../styles/details-card.css';
import '../styles/form-actions.css';
import '../styles/key-steps.css';

const LIST = '/more/connections';

/** Connects a provider with a key. */
export function ConnectionForm() {
  const titleId = useTitleId();
  const list = useQuery(connectionsQuery);
  const accounts = useQuery(accountsQuery);
  const failed = list.isError ? list : accounts.isError ? accounts : null;
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="New connection" backTo={LIST} />
      {list.data !== undefined && accounts.data !== undefined ? (
        list.data.ready ? (
          <NewConnectionFields list={list.data} accounts={accounts.data} />
        ) : (
          <NotReady />
        )
      ) : failed !== null ? (
        <LoadProblem error={failed.error} onRetry={() => void failed.refetch()} />
      ) : (
        <Skeleton />
      )}
    </section>
  );
}

/** Puts a new key in place of the one a connection has. */
export function ReplaceKey() {
  const titleId = useTitleId();
  const { connectionId = '' } = useParams<'connectionId'>();
  const list = useQuery(connectionsQuery);
  const connection = list.data?.connections.find((c) => c.id === connectionId);
  const connector = list.data?.connectors.find((c) => c.id === connection?.connector);
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Replace the key" backTo={`${LIST}/${connectionId}`} />
      {connector !== undefined ? (
        list.data?.ready === true ? (
          <NewKeyFields connectionId={connectionId} connector={connector} />
        ) : (
          <NotReady />
        )
      ) : list.isError ? (
        <LoadProblem error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data !== undefined ? (
        <Notice>This connection no longer exists.</Notice>
      ) : (
        <Skeleton />
      )}
    </section>
  );
}

const keyId = (field: { key: string }) => `credential-${field.key}`;

/** The typed keys of a connector. They live in this form only, never in a query or the address. */
function useKeys(connector: ConnectorInfo | undefined) {
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const fields = connector?.credentials ?? [];
  const missing = fields.find((f) => (typed[f.key] ?? '').trim() === '');
  return {
    typed,
    set: (key: string, value: string) => setTyped((t) => ({ ...t, [key]: value })),
    clear: () => setTyped({}),
    /** The id of the first empty field, or null. */
    missing: missing === undefined ? null : keyId(missing),
    values: () => Object.fromEntries(fields.map((f) => [f.key, (typed[f.key] ?? '').trim()])),
  };
}

function KeyCard(props: {
  connector: ConnectorInfo;
  keys: ReturnType<typeof useKeys>;
  attempted: boolean;
}) {
  const { connector, keys, attempted } = props;
  return (
    <>
      <Card id="steps" title="Make a view-only key">
        <ol className="key-steps">
          {connector.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Card>
      <Card id="key" title="Key">
        <Rows>
          {connector.credentials.map((field) => {
            const value = keys.typed[field.key] ?? '';
            return (
              <FieldRow
                key={field.key}
                id={keyId(field)}
                name={keyId(field)}
                label={field.label}
                type={field.secret ? 'password' : 'text'}
                // Not a password of this site: the browser should not offer to keep it.
                autoComplete={field.secret ? 'new-password' : 'off'}
                autoCapitalize="off"
                spellCheck={false}
                maxLength={500}
                placeholder="Paste it here"
                value={value}
                error={attempted && value.trim() === '' ? `Enter the ${field.label}` : null}
                onChange={(event) => keys.set(field.key, event.target.value)}
              />
            );
          })}
        </Rows>
      </Card>
    </>
  );
}

function FormEnd({ form, children }: { form: Submit<string>; children: ReactNode }) {
  return (
    <div className="form-actions">
      {form.problem === null ? null : (
        <p role="alert" className="form-actions__problem">
          {form.problem}
        </p>
      )}
      <button type="submit" className="button button--block" disabled={form.busy}>
        {form.busy ? 'Checking the key' : children}
      </button>
    </div>
  );
}

const NEW_ACCOUNT = 'new';

function NewConnectionFields(props: { list: ConnectionList; accounts: readonly Account[] }) {
  const { connectors, connections } = props.list;
  const navigate = useNavigate();
  const [connectorId, setConnectorId] = useState(connectors[0]?.id ?? '');
  const connector = connectors.find((c) => c.id === connectorId);
  const [pickedType, setPickedType] = useState<AccountType | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [target, setTarget] = useState(NEW_ACCOUNT);
  const keys = useKeys(connector);

  const type = pickedType ?? connector?.usualType ?? 'general';
  const name = typedName ?? connector?.name ?? '';
  // Accounts of this provider that are kept by hand can go on with the connection.
  const connected = new Set(connections.flatMap((c) => c.accounts.map((a) => a.id)));
  const free = props.accounts.filter((a) => a.institution === connectorId && !connected.has(a.id));

  const form = useSubmit(problemText, () => {
    if (name.trim() === '') return 'name';
    if (keys.missing !== null) return keys.missing;
    return async () => {
      const id = await api.connect({
        connector: connectorId,
        name: name.trim(),
        type,
        credentials: keys.values(),
        accountId: target === NEW_ACCOUNT ? null : target,
      });
      await connectionsChanged();
      await navigate(`${LIST}/${id}`, { replace: true, state: { notice: 'Connected.' } });
    };
  });

  if (connector === undefined) return null;
  return (
    <form noValidate className="stack" onSubmit={form.onSubmit}>
      <Card id="details" title="Details">
        <Rows>
          <SelectRow
            id="connector"
            label="Provider"
            value={connectorId}
            options={connectors.map((c) => c.id)}
            name={(id) => connectors.find((c) => c.id === id)?.name ?? id}
            onChange={(id) => {
              setConnectorId(id);
              setTarget(NEW_ACCOUNT);
              keys.clear();
            }}
          />
          {free.length === 0 ? null : (
            <SelectRow
              id="target"
              label="Save to"
              value={target}
              options={[NEW_ACCOUNT, ...free.map((a) => a.id)]}
              name={(id) => free.find((a) => a.id === id)?.name ?? 'A new account'}
              onChange={setTarget}
            />
          )}
          {target === NEW_ACCOUNT && !connector.manyAccounts ? (
            <SelectRow
              id="type"
              label="Type"
              value={type}
              options={ACCOUNT_TYPES}
              name={accountTypeLabel}
              onChange={setPickedType}
            />
          ) : null}
          <FieldRow
            id="name"
            name="name"
            label="Name"
            autoComplete="off"
            maxLength={MAX_ACCOUNT_NAME}
            value={name}
            error={form.attempted && name.trim() === '' ? 'Enter a name' : null}
            onChange={(event) => setTypedName(event.target.value)}
          />
        </Rows>
      </Card>
      {connector.manyAccounts ? (
        <Notice>
          Every account that the key reads is added, with its own name. Check the type of each one
          after that: allowances and gains depend on it. If you keep one of them here already,
          delete the old one, or it counts twice.
        </Notice>
      ) : null}
      {target === NEW_ACCOUNT ? null : (
        <Notice>
          This account keeps its past values. Payments you typed in stay too, so remove any that{' '}
          {connector.name} also lists.
        </Notice>
      )}
      <KeyCard connector={connector} keys={keys} attempted={form.attempted} />
      <FormEnd form={form}>Connect</FormEnd>
    </form>
  );
}

function NewKeyFields(props: { connectionId: string; connector: ConnectorInfo }) {
  const { connectionId, connector } = props;
  const navigate = useNavigate();
  const keys = useKeys(connector);
  const form = useSubmit(problemText, () => {
    if (keys.missing !== null) return keys.missing;
    return async () => {
      await api.replaceKey(connectionId, keys.values());
      await connectionsChanged();
      navigateUp(navigate, `${LIST}/${connectionId}`);
    };
  });
  return (
    <form noValidate className="stack" onSubmit={form.onSubmit}>
      <KeyCard connector={connector} keys={keys} attempted={form.attempted} />
      <FormEnd form={form}>Save the new key</FormEnd>
    </form>
  );
}

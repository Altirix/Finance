import {
  ACCOUNT_TYPES,
  accountTypeLabel,
  holdsMoney,
  MAX_ACCOUNT_NAME,
  MAX_CREDENTIAL,
  SIGNED_IN_PATH,
  type Account,
  type AccountType,
  type ConnectionList,
  type ConnectorInfo,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { goTo } from '../api/leave';
import { accountsQuery, connectionsChanged, connectionsQuery } from '../api/queries';
import { useNavigate, useSearchParams } from '../app/router';
import { navigateUp } from '../app/up';
import { Card, Rows, SelectRow } from '../components/Card';
import { FieldRow } from '../components/FieldRow';
import { LinkedText } from '../components/LinkedText';
import { Loaded } from '../components/Loaded';
import { Notice } from '../components/Notice';
import { SaveBar } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { useSubmit } from '../components/useSubmit';
import { NotReady } from './Connections';
import { replaceText, useConnection } from './useConnection';
import '../styles/key-steps.css';

const LIST = '/more/connections';

/** Connects a provider with a key. */
export function ConnectionForm() {
  const list = useQuery(connectionsQuery);
  const accounts = useQuery(accountsQuery);
  return (
    <Screen title="New connection" backTo={LIST}>
      <Loaded query={list}>
        {(connections) => (
          <Loaded query={accounts}>
            {(kept) =>
              connections.ready ? (
                <NewConnectionFields list={connections} accounts={kept} />
              ) : (
                <NotReady />
              )
            }
          </Loaded>
        )}
      </Loaded>
    </Screen>
  );
}

/** Puts a new key in place of the one a connection has. */
export function ReplaceKey() {
  const { connectionId, list, connector } = useConnection();
  return (
    <Screen title={replaceText(connector)} backTo={`${LIST}/${connectionId}`}>
      <Loaded query={list}>
        {({ ready }) =>
          connector === undefined || connector.signIn ? (
            <Notice>This connection has no key to replace.</Notice>
          ) : ready ? (
            <NewKeyFields connectionId={connectionId} connector={connector} />
          ) : (
            <NotReady />
          )
        }
      </Loaded>
    </Screen>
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

const stepsTitle = ({ keyless, signIn }: ConnectorInfo): string => {
  if (signIn) return 'Before you sign in';
  return keyless ? 'What to enter' : 'Make a view-only key';
};

function KeyCard(props: {
  connector: ConnectorInfo;
  keys: ReturnType<typeof useKeys>;
  attempted: boolean;
}) {
  const { connector, keys, attempted } = props;
  return (
    <>
      <Card id="steps" title={stepsTitle(connector)}>
        <ol className="key-steps">
          {connector.steps.map((step) => (
            <li key={step}>
              <LinkedText>{step}</LinkedText>
            </li>
          ))}
        </ol>
      </Card>
      <Card id="key" title={connector.keyless ? 'Wallet' : 'Key'}>
        <Rows>
          {connector.signIn ? (
            <FieldRow
              id="redirect-url"
              label="Redirect URL"
              readOnly
              value={window.location.origin + SIGNED_IN_PATH}
              onFocus={(event) => event.target.select()}
            />
          ) : null}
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
                maxLength={MAX_CREDENTIAL}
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

const NEW_ACCOUNT = 'new';
const MONEY_TYPES = ACCOUNT_TYPES.filter(holdsMoney);

/** The form with a provider, and maybe a type of account, picked already. */
export const newConnectionPath = (picked: { provider: string; type?: AccountType }): string =>
  `${LIST}/new?${new URLSearchParams(picked).toString()}`;

function NewConnectionFields(props: { list: ConnectionList; accounts: readonly Account[] }) {
  const { connectors, connections } = props.list;
  const navigate = useNavigate();
  const [asked] = useSearchParams();
  const [connectorId, setConnectorId] = useState(
    () => (connectors.find((c) => c.id === asked.get('provider')) ?? connectors[0])?.id ?? '',
  );
  const connector = connectors.find((c) => c.id === connectorId);
  const [pickedType, setPickedType] = useState<AccountType | null>(
    () => MONEY_TYPES.find((t) => t === asked.get('type')) ?? null,
  );
  const [typedName, setTypedName] = useState<string | null>(null);
  const [target, setTarget] = useState(NEW_ACCOUNT);
  /** What the provider wants to know before the sign-in, such as which bank. */
  const [choices, setChoices] = useState<readonly string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const keys = useKeys(connector);

  // Accounts of this provider that are kept by hand can go on with the connection.
  const connected = new Set(connections.flatMap((c) => c.accounts.map((a) => a.id)));
  const here = props.accounts.filter((a) => a.institution === connectorId);
  const free = here.filter((a) => !connected.has(a.id));
  // With the usual account connected already, such as the ISA, the next key is for another one.
  const hasUsual = here.some((a) => connected.has(a.id) && a.type === connector?.usualType);
  const usualType = connector?.keyPerAccount && hasUsual ? 'general' : connector?.usualType;
  const type = pickedType ?? usualType ?? 'general';
  const name = typedName ?? connector?.name ?? '';

  const form = useSubmit(problemText, () => {
    if (name.trim() === '') return 'name';
    if (keys.missing !== null) return keys.missing;
    if (connector?.signIn === true) {
      return async () => {
        const step = await api.startConnection({
          connector: connectorId,
          name: name.trim(),
          type,
          credentials: keys.values(),
          choice: picked,
        });
        if ('url' in step) {
          goTo(step.url);
          return;
        }
        setChoices(step.choices);
        setPicked(step.choices[0] ?? null);
        form.reset();
      };
    }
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
              setChoices([]);
              setPicked(null);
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
              options={MONEY_TYPES}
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
      {connector.untested ? (
        <Notice tone="warning">
          Nobody has tried {connector.name} with a real account yet. After you connect, compare the
          value and the payments with what the provider shows.
        </Notice>
      ) : null}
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
      {choices.length === 0 ? null : (
        <Card id="choice" title="Your bank">
          <Rows>
            <SelectRow
              id="bank"
              label="Bank"
              value={picked ?? ''}
              options={choices}
              name={(bank) => bank}
              onChange={setPicked}
            />
          </Rows>
        </Card>
      )}
      <SaveBar form={form} busyText="Checking">
        {connector.signIn ? 'Continue' : 'Connect'}
      </SaveBar>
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
      <SaveBar form={form} busyText="Checking">
        {connector.keyless ? 'Save the new addresses' : 'Save the new key'}
      </SaveBar>
    </form>
  );
}

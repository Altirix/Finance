import type { ConnectorInfo } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { connectionsQuery } from '../api/queries';
import { useParams } from '../app/router';

/** The connection that the address names, and its provider. Undefined while loading or gone. */
export function useConnection() {
  const { connectionId = '' } = useParams<'connectionId'>();
  const list = useQuery(connectionsQuery);
  const connection = list.data?.connections.find((c) => c.id === connectionId);
  const connector = list.data?.connectors.find((c) => c.id === connection?.connector);
  return { connectionId, list, connection, connector };
}

/** The name of the page and the row that change what was typed in. */
export const replaceText = (connector: ConnectorInfo | undefined): string =>
  connector?.keyless === true ? 'Change the addresses' : 'Replace the key';

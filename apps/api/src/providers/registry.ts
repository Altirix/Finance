import { ajBellCash, ajBellTransactions } from './ajbell';
import { investEngineTrades } from './investengine';
import type { Connector, FileReader } from './types';

/** Every way data comes in, besides typing it. Add a provider here. */
export const CONNECTORS: readonly Connector[] = [];
export const FILE_READERS: readonly FileReader[] = [
  investEngineTrades,
  ajBellTransactions,
  ajBellCash,
];

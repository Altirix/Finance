import { ajBellCash, ajBellTransactions } from './ajbell';
import { binance } from './binance';
import { exchanges } from './exchanges';
import { investEngineTrades } from './investengine';
import { kraken } from './kraken';
import { snaptrade } from './snaptrade';
import { trading212 } from './trading212';
import type { Connector, FileReader } from './types';

/** Every way data comes in, besides typing it. Add a provider here. */
export const CONNECTORS: readonly Connector[] = [
  trading212,
  snaptrade,
  kraken,
  binance,
  ...exchanges,
];
export const FILE_READERS: readonly FileReader[] = [
  investEngineTrades,
  ajBellTransactions,
  ajBellCash,
];

import { ajBellCash, ajBellTransactions } from './ajbell';
import { binance } from './binance';
import { investEngineTrades } from './investengine';
import { kraken } from './kraken';
import { lunchFlow } from './lunchflow';
import { snaptrade } from './snaptrade';
import { starling } from './starling';
import { trading212 } from './trading212';
import type { Connector, FileReader } from './types';
import { wise } from './wise';

/** Every way data comes in, besides typing it. Add a provider here. */
export const CONNECTORS: readonly Connector[] = [
  trading212,
  snaptrade,
  kraken,
  binance,
  starling,
  lunchFlow,
  wise,
];
export const FILE_READERS: readonly FileReader[] = [
  investEngineTrades,
  ajBellTransactions,
  ajBellCash,
];

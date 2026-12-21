import { binance } from './binance';
import { kraken } from './kraken';
import { trading212 } from './trading212';
import type { Connector, FileReader } from './types';

/** Every way data comes in, besides typing it. Add a provider here. */
export const CONNECTORS: readonly Connector[] = [trading212, kraken, binance];
export const FILE_READERS: readonly FileReader[] = [];

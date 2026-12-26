import { ajBellCash, ajBellTransactions } from './ajbell';
import { alpaca } from './alpaca';
import { binance } from './binance';
import { bitcoin } from './bitcoin';
import { bitpanda } from './bitpanda';
import { coinbase } from './coinbase';
import { enableBanking } from './enablebanking';
import { ethereum } from './ethereum';
import { exchanges } from './exchanges';
import { etoro } from './etoro';
import { freetradeActivity } from './freetrade';
import { interactiveBrokers } from './interactivebrokers';
import { investEngineTrades } from './investengine';
import { kraken } from './kraken';
import { lunchFlow } from './lunchflow';
import { monzo } from './monzo';
import { robinhoodActivity } from './robinhood';
import { snaptrade } from './snaptrade';
import { starling } from './starling';
import { tastytrade } from './tastytrade';
import { trading212 } from './trading212';
import type { Connector, FileReader } from './types';
import { wise } from './wise';

/** Every way data comes in, besides typing it. Add a provider here. */
export const CONNECTORS: readonly Connector[] = [
  trading212,
  snaptrade,
  interactiveBrokers,
  etoro,
  alpaca,
  tastytrade,
  kraken,
  binance,
  coinbase,
  bitpanda,
  ...exchanges,
  bitcoin,
  ethereum,
  starling,
  monzo,
  enableBanking,
  lunchFlow,
  wise,
];
export const FILE_READERS: readonly FileReader[] = [
  investEngineTrades,
  ajBellTransactions,
  ajBellCash,
  freetradeActivity,
  robinhoodActivity,
];

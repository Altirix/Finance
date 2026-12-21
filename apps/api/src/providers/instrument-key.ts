import type { ProviderInstrument } from './types';

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

/**
 * The identity of an instrument across providers: its ISIN, a coin's symbol, else the source's own
 * id. `source` is the id of the connector or file reader.
 */
export function instrumentKey(source: string, instrument: ProviderInstrument): string {
  const isin = instrument.isin?.trim().toUpperCase();
  if (isin !== undefined && ISIN.test(isin)) return `isin:${isin}`;
  if (instrument.kind === 'crypto' && instrument.symbol !== null) {
    return `crypto:${instrument.symbol.trim().toUpperCase()}`;
  }
  return `${source}:${instrument.localId}`;
}

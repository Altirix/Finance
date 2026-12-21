import type { PriceListing } from '@finance/core';

/** A daily closing price, in major units: never pence. */
export interface Close {
  date: string;
  price: string;
  currency: string;
}

export const PRICE_PROBLEMS = [
  'key_refused',
  'limit_reached',
  'unreachable',
  'unexpected',
] as const;
export type PriceProblem = (typeof PRICE_PROBLEMS)[number];

/** A request to the price service that failed. The message is logged: never put the key in it. */
export class PriceError extends Error {
  override name = 'PriceError';
  constructor(readonly problem: PriceProblem) {
    super(problem);
  }
}

/** A service that knows daily closing prices. Every method throws `PriceError`. */
export interface PriceSource {
  /** Finds instruments by ISIN, ticker or name. */
  search(query: string): Promise<PriceListing[]>;
  closes(listing: { code: string; currency: string }, from: string, to: string): Promise<Close[]>;
  /** How much of `currency` one pound bought on each day. */
  rates(currency: string, from: string, to: string): Promise<{ date: string; perPound: string }[]>;
}

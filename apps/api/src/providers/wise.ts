import { z } from 'zod';
import { accountName, balanceData, bearer, getWithToken } from './bank';
import { readAnswer } from './http';
import { Decimal, minorOf } from './numbers';
import type { Connector, ProviderAccount, ReadContext } from './types';

/*
 * Wise (https://docs.wise.com/api-reference/balance) with a personal token. Each currency and each
 * jar is an account here. In the UK such a token reads balances but no statements, so there is no
 * history.
 */

const ORIGIN = 'https://api.wise.com';
const NAME = 'Wise';

const get = (context: ReadContext, path: string) =>
  getWithToken(context, NAME, `${ORIGIN}${path}`, bearer(context));

const Id = z.union([z.string(), z.number()]).transform(String);
const Profiles = z.array(z.object({ id: Id }));
const Balances = z.array(
  z.object({
    id: Id,
    currency: z.string(),
    type: z.string(),
    name: z.string().nullish(),
    totalWorth: z.object({ value: Decimal, currency: z.string() }),
    visible: z.boolean().nullish(),
  }),
);

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const profiles = readAnswer(Profiles, await get(context, '/v2/profiles'), 'profiles');
  const read: ProviderAccount[] = [];
  for (const profile of profiles) {
    const path = `/v4/profiles/${encodeURIComponent(profile.id)}/balances?types=STANDARD,SAVINGS`;
    for (const balance of readAnswer(Balances, await get(context, path), 'balances')) {
      if (balance.visible === false) continue;
      const { value, currency } = balance.totalWorth;
      read.push({
        externalId: balance.id,
        name: accountName(NAME, balance.name?.trim() || balance.currency),
        institution: 'wise',
        type: balance.type === 'SAVINGS' ? 'savings' : 'current',
        data: balanceData(minorOf(value, currency), currency, context.now),
      });
    }
  }
  return read;
}

export const wise: Connector = {
  id: 'wise',
  name: NAME,
  usualType: 'current',
  manyAccounts: true,
  untested: true,
  credentials: [{ key: 'token', label: 'API token', secret: true }],
  steps: [
    'Sign in at wise.com, turn on two-step sign-in, and open wise.com/your-account/integrations-and-tools/api-tokens. Some personal accounts do not have this page.',
    'Add a token and choose Read only. Wise does not tell Finance what a token can do, so Finance cannot check this for you.',
    'Copy the token. Finance keeps what each currency and jar holds. Wise gives no payments to these tokens in the UK.',
  ],
  readNow,
};

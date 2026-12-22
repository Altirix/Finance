import {
  NewConnection,
  NewCredentials,
  NewSignIn,
  SIGNED_IN_PATH,
  SignInReturn,
  type AddedAccounts,
  type SignInStep,
} from '@finance/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { readBody, readParam } from '../http/request';

const Id = z.uuid();

/** No answer holds a key, not even a part of one. */
export function connectionRoutes({
  connections,
  publicOrigin,
}: Pick<AppDeps, 'connections' | 'publicOrigin'>) {
  const returnUrl = publicOrigin + SIGNED_IN_PATH;
  return new Hono()
    .get('/', async (c) => c.json(await connections.list()))
    .post('/', async (c) =>
      c.json({ id: await connections.connect(await readBody(c, NewConnection)) }, 201),
    )
    .post('/sign-in', async (c) => {
      const step = await connections.signIn(await readBody(c, NewSignIn), returnUrl);
      return c.json(step satisfies SignInStep);
    })
    .post('/signed-in', async (c) =>
      c.json({ id: await connections.finishSignIn(await readBody(c, SignInReturn)) }, 201),
    )
    .post('/:id/sign-in', async (c) => {
      const step = await connections.signInAgain(readParam(c, 'id', Id), returnUrl);
      return c.json(step satisfies SignInStep);
    })
    .put('/:id/credentials', async (c) => {
      const id = readParam(c, 'id', Id);
      const { credentials } = await readBody(c, NewCredentials);
      await connections.replaceKey(id, credentials);
      return c.body(null, 204);
    })
    .post('/:id/read', async (c) => {
      await connections.readSoon(readParam(c, 'id', Id));
      return c.body(null, 202);
    })
    .post('/:id/accounts', async (c) =>
      c.json({
        added: await connections.addNewAccounts(readParam(c, 'id', Id)),
      } satisfies AddedAccounts),
    )
    .delete('/:id', async (c) => {
      await connections.disconnect(readParam(c, 'id', Id));
      return c.body(null, 204);
    });
}

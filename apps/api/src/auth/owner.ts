import type { Database } from '../db/client';
import { owner, sessions } from '../db/schema/index';
import { hashPassword } from './password';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 200;

export async function readPasswordHash(db: Database): Promise<string | null> {
  const [row] = await db.select({ hash: owner.passwordHash }).from(owner);
  return row?.hash ?? null;
}

/** Sets or replaces the password, and signs every browser out. */
export async function setPassword(db: Database, password: string): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new RangeError(
      `Use a password of ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  const row = { passwordHash: await hashPassword(password), passwordSetAt: new Date() };
  await db.transaction(async (tx) => {
    await tx.insert(owner).values(row).onConflictDoUpdate({ target: owner.id, set: row });
    await tx.delete(sessions);
  });
}

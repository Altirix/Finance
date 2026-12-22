/** Why a provider could not be read. Stored as text: change the words shown, never the key. */
export const CONNECTION_PROBLEMS = [
  /** The provider does not accept the key: wrong, expired or removed. */
  'key_refused',
  /** The key can trade or move money. */
  'key_too_powerful',
  /** The key may not read something that is needed. */
  'key_lacks_access',
  /** The stored key cannot be decrypted: the server's own key changed. */
  'key_unreadable',
  /** The provider is no longer signed in to a broker that it reads for you. */
  'sign_in_again',
  /** The key works, but there is nothing for it to read. */
  'no_accounts',
  /** Too many requests. */
  'busy',
  'unreachable',
  /** The provider does not answer from where the server is. */
  'region_blocked',
  'unexpected',
] as const;
export type ConnectionProblem = (typeof CONNECTION_PROBLEMS)[number];

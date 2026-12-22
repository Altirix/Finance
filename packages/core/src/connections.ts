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
  /** The sign-in at the bank has run out or was taken back: sign in there again. */
  'consent_ended',
  /** The person still has to allow Finance in the bank's own app. */
  'not_approved',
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

/** The page of the app that a provider sends the browser back to after a sign-in there. */
export const SIGNED_IN_PATH = '/more/connections/signed-in';

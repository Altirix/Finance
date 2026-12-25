/*
 * Finance goes to the SSO provider by itself, once: a second time without a sign-in in between waits
 * for the button, so a sign-in that does not work cannot go round for ever. Kept per tab, so
 * opening Finance anew goes to the provider again.
 */
const KEY = 'finance:auto-sign-in';

/** Whether to go to the provider now. True at most once until `allowAutoSignIn`. */
export function takeAutoSignIn(): boolean {
  try {
    if (window.sessionStorage.getItem(KEY) !== null) return false;
    window.sessionStorage.setItem(KEY, 'used');
    return true;
  } catch {
    // Storage may be blocked: nothing would stop a second time, so the button it is.
    return false;
  }
}

/** This browser is signed in: the next time it is not, Finance may go by itself again. */
export function allowAutoSignIn(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Never taken either.
  }
}

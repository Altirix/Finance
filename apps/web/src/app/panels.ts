/**
 * Screens that open as a panel beside the screen they came from, on a wide window, as in Balance:
 * forms, what an account's Manage list opens, the figures behind a row of
 * Tax, and the pages under More. Returns the path of the
 * screen behind, or null when `pathname` is a page of its own. A page with a chart or its own
 * figures (an account, a holding, how it grew, the tax return) keeps the whole window.
 */
export function pageBehind(pathname: string): string | null {
  if (pathname === '/accounts/new') return '/accounts';
  if (pathname === '/overview/values/new') return '/overview';
  const [, account] =
    /^(\/accounts\/[^/]+)\/(?:edit|import|prices|transfer\/new)$/.exec(pathname) ?? [];
  if (account !== undefined) return account;
  if (/^\/tax\/(?!return)/.test(pathname)) return '/tax';
  return pathname.startsWith('/more/') ? '/more' : null;
}

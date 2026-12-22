/**
 * Screens that open as a panel beside the screen they came from, on a wide window, as in Balance:
 * forms, and the pages under More. Returns the path of the screen behind, or null when `pathname`
 * is a page of its own. A page with a chart (an account, a holding) keeps the whole window.
 */
export function pageBehind(pathname: string): string | null {
  if (pathname === '/accounts/new') return '/accounts';
  if (/^\/accounts\/[^/]+\/edit$/.test(pathname)) return pathname.slice(0, -'/edit'.length);
  return pathname.startsWith('/more/') ? '/more' : null;
}

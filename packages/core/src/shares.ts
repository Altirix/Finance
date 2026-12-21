/**
 * Each amount's share of the whole in whole percent. The shares add up to exactly 100, so the
 * largest remainders are rounded up. An amount of zero or below (an overdraft) has no share: null.
 */
export function sharesOf(amounts: readonly number[]): (number | null)[] {
  const whole = amounts.reduce((total, amount) => total + Math.max(0, amount), 0);
  const exact = amounts.map((amount) => (amount > 0 ? (amount / whole) * 100 : null));
  const shares = exact.map((share) => (share === null ? null : Math.floor(share)));
  const missing = 100 - shares.reduce<number>((total, share) => total + (share ?? 0), 0);
  exact
    .flatMap((share, index) => (share === null ? [] : [{ index, left: share % 1 }]))
    .sort((a, b) => b.left - a.left)
    .slice(0, missing)
    .forEach(({ index }) => (shares[index] = (shares[index] ?? 0) + 1));
  return shares;
}

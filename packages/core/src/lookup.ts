/**
 * `map[key]` when the map holds `key` as its own key, else undefined. A key such as `constructor` must
 * never read the object prototype.
 */
export function ownEntry<T>(map: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

/** True for an object (not null, not an array): its keys can be read as unknown values. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

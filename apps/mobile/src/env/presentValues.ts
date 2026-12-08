/**
 * Drops the keys that have no value. Expo's manifest turns a null into `{}`, which the app
 * would then read as a malformed setting instead of one that is not set.
 */
export function presentValues(
  values: Readonly<Record<string, string | null>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== null),
  );
}

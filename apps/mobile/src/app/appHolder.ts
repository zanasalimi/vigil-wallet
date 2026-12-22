/**
 * Builds a value on first use and hands the same one back after that. An Android relaunch
 * mounts the root layout again inside the same JavaScript runtime, and a second app built
 * beside the first would hold its own shell and its own store token, so the first one's
 * saves would be refused.
 */
export function createHolder<T>(create: () => T): () => T {
  let held: { value: T } | null = null;
  return () => {
    held ??= { value: create() };
    return held.value;
  };
}

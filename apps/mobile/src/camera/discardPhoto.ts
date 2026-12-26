function withSlash(uri: string): string {
  return uri.endsWith('/') ? uri : `${uri}/`;
}

/** True when the uri names a file below the directory, with no way to climb out of it. */
export function isInsideDirectory(uri: string, directory: string): boolean {
  const prefix = withSlash(directory);
  if (!uri.startsWith(prefix) || uri.length === prefix.length) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    return false;
  }
  return !decoded.split(/[/\\]/).includes('..');
}

/**
 * Removes the copy the picker made. The picker can answer with a uri outside the app's cache, such
 * as the user's own photo, which Vigil must never delete. A failed delete is dropped so it cannot
 * hide the scan result.
 */
export function discardPickedCopy(
  uri: string,
  cacheDirectory: string,
  remove: (uri: string) => void,
): Promise<void> {
  if (isInsideDirectory(uri, cacheDirectory)) {
    try {
      remove(uri);
    } catch {
      // The copy stays until the system clears the cache.
    }
  }
  return Promise.resolve();
}

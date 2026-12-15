export type RpcUrlResult =
  { ok: true; url: string } | { ok: false; reason: 'invalid' | 'insecure' | 'credentials' };

/**
 * A node address the person typed. Only https is accepted, so what the node answers cannot be
 * changed on the way, and an address with a user name in it is refused so no login is stored.
 */
export function validateRpcUrl(text: string): RpcUrlResult {
  const trimmed = text.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: parsed.host === '' ? 'invalid' : 'insecure' };
  }
  if (parsed.username !== '' || parsed.password !== '') return { ok: false, reason: 'credentials' };
  if (parsed.host === '') return { ok: false, reason: 'invalid' };
  return { ok: true, url: trimmed };
}

/** What the screen shows for a stored address: the host only, since the path often holds a key. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

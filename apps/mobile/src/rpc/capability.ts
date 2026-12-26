/** viem keeps the HTTP status on the error it wraps, and an empty body leaves nothing else to read. */
function hasStatus(error: unknown, status: number): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ('status' in error && error.status === status) return true;
  return 'cause' in error && hasStatus(error.cause, status);
}

/**
 * True when an endpoint refuses a method or a parameter shape it does not serve, such as an
 * address-less `eth_getLogs` on a free public node. The endpoint is healthy; it just cannot
 * answer this question, so the caller asks another one and the pool does not rest it.
 */
/**
 * True when an endpoint turned a request away for its rate or size limits. Public nodes do this
 * to bursts, and a moment later the same request goes through.
 */
export function isRateLimitError(error: unknown): boolean {
  if (hasStatus(error, 429)) return true;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (code === -32005 || code === -32007 || code === 429) return true;
  return /rate limit|too many requests|exceeds defined limit|request limit/.test(message);
}

export function isCapabilityError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (code === -32601) return true;
  return /please specify an address|method not found|not supported|unsupported|not available for|does not exist\/is not available/.test(
    message,
  );
}

/**
 * True when an endpoint refuses a method or a parameter shape it does not serve, such as an
 * address-less `eth_getLogs` on a free public node. The endpoint is healthy; it just cannot
 * answer this question, so the caller asks another one and the pool does not rest it.
 */
export function isCapabilityError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (code === -32601) return true;
  return /please specify an address|method not found|not supported|unsupported|not available for|does not exist\/is not available/.test(
    message,
  );
}

const projectIdPattern = /^[0-9a-f]{32}$/;

/**
 * The WalletConnect project id from the app's `extra` config block, or null when it is
 * missing or malformed. The caller reports "not configured" and never prints the value:
 * it identifies this app to a third-party service.
 */
export function readProjectId(extra: Readonly<Record<string, unknown>> | undefined): string | null {
  const value = extra?.['walletConnectProjectId'];
  return typeof value === 'string' && projectIdPattern.test(value) ? value : null;
}

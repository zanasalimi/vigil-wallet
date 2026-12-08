export interface BackendConfig {
  /** Lowercase scheme://host[:port], the form the request protection binds to. */
  origin: string;
  /** The public https address WalletConnect shows dapps as this wallet's own, if set. */
  walletConnectMetadataUrl: string | null;
}

/** What `adb reverse tcp:8080 tcp:8080` makes reachable from an emulator or a USB device. */
export const devBackendUrl = 'http://localhost:8080';

const maxUrlLength = 256;
const originPattern = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?\/?$/i;
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const defaultPorts = { http: 80, https: 443 } as const;

/**
 * The origin of a backend URL, or null when the URL is not acceptable: https only (plain
 * http on loopback in development builds), no credentials, path, query or fragment, ASCII
 * host. The result is exactly the string the server compares the request's origin to.
 */
export function normalizeOrigin(url: string, development: boolean): string | null {
  if (url.length > maxUrlLength) return null;
  const match = originPattern.exec(url);
  const scheme = match?.[1]?.toLowerCase();
  const host = match?.[2]?.toLowerCase();
  if (match === null || (scheme !== 'http' && scheme !== 'https') || host === undefined) {
    return null;
  }
  if (scheme === 'http' && !(development && loopbackHosts.has(host))) return null;
  const portText = match[3];
  const port = portText === undefined ? defaultPorts[scheme] : Number(portText);
  if (port < 1 || port > 65_535) return null;
  return `${scheme}://${host}${port === defaultPorts[scheme] ? '' : `:${String(port)}`}`;
}

/**
 * Reads the build's backend settings from the Expo `extra` block. A release build with no
 * valid backend has none: requests then read as unavailable and nothing falls back to a
 * guessed address.
 */
export function readBackendConfig(
  extra: Readonly<Record<string, unknown>> | undefined,
  development: boolean,
): BackendConfig | null {
  const configured = extra?.['backendUrl'];
  // Expo's manifest serves a value that is not set as `{}`.
  const unset =
    configured === undefined ||
    configured === null ||
    (typeof configured === 'object' && Object.keys(configured).length === 0);
  const url = unset ? devBackendUrl : configured;
  if (typeof url !== 'string') return null;
  const origin = normalizeOrigin(url, development);
  if (origin === null) return null;
  const metadata = extra?.['walletConnectMetadataUrl'];
  const metadataOrigin = typeof metadata === 'string' ? normalizeOrigin(metadata, false) : null;
  return { origin, walletConnectMetadataUrl: metadataOrigin };
}

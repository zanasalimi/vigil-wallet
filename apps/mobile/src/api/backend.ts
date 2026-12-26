import type { Address } from 'viem';
import type { PriceClient } from '../wallet/services';
import { supportedChains } from '../chains/chains';
import { fetchHistory, fetchPrices } from '../prices/prices';
import { createStore, type Store } from '../store/store';
import type { PhishingList } from '../walletconnect/phishing';
import type { BackendConfig } from './config';
import { fetchFlags, type FlagsResult } from './flags';
import { checkHealth, probeBackend, type HealthResult } from './health';
import { createBackendMonitor, type BackendStatus } from './monitor';
import { createPhishingSource } from './phishingSource';
import { createPhishingState, type PhishingState } from './phishingState';
import { createQueueCache } from './queueCache';
import { singleFlight } from './singleFlight';
import { requestApprovals, type ApprovalsQuery, type ApprovalsResult } from '../approvals/request';
import {
  registerPushToken,
  watchVault,
  type VaultWatchInput,
  type WriteResult,
} from '../push/registration';
import type { PushPlatform } from '../push/port';
import { requestRisk, type RiskQuery, type RiskResult } from './risk';
import { requestVerdict, type VerdictInput, type VerdictResult } from './simulate';
import {
  requestVaultQueue,
  requestVaultWatch,
  type VaultQueueQuery,
  type VaultQueueResult,
} from '../vaults/serverQueue';
import { createSender, type FetchResponse, type Protection } from './signedRequest';

export interface BackendServices {
  /** False while the limited-protection banner should show. */
  status: Store<BackendStatus>;
  /** Host of the backend in use, for the settings row; null when the build has none. */
  host: string | null;
  verdict: (query: VerdictInput) => Promise<VerdictResult>;
  /** What the server knows about one address, for the core to count. */
  risk: (query: RiskQuery) => Promise<RiskResult>;
  /** One page of the owner's approvals on one chain, signed and verified. */
  approvals: (query: ApprovalsQuery) => Promise<ApprovalsResult>;
  flags: (since: string | undefined) => Promise<FlagsResult>;
  /** One page of a vault's queue from the server. An accelerator: the app checks it on chain. */
  vaultQueue: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
  /** Adds a vault to the watch set for 30 days. False when the server did not take it. */
  vaultWatch: (vault: { chainId: number; safe: Address; delay: Address }) => Promise<boolean>;
  /** Registers this install's push token: provider, token and platform, nothing else. */
  registerPush: (input: { token: string; platform: PushPlatform }) => Promise<WriteResult>;
  /** Adds one vault to the public watch set. */
  watchVault: (input: VaultWatchInput) => Promise<WriteResult>;
  phishing: PhishingState;
  /** The "Test connection" action: `GET /health` with its 3 second timeout. */
  health: () => Promise<HealthResult>;
  /** One round of the 60 second foreground poll. */
  probe: () => Promise<void>;
  /** Whether a verified signed response arrived in the last thirty seconds. */
  answeredRecently: () => boolean;
}

export interface BackendDeps {
  config: BackendConfig | null;
  protection: Protection;
  fetch: (url: string, init: RequestInit) => Promise<FetchResponse>;
  nowSeconds: () => number;
  nowMs: () => number;
  bundledPhishing: PhishingList;
}

/**
 * Wires the backend client together: one protected sender watched by one monitor, and every
 * endpoint on top of it. A build without a backend answers every call as unavailable and never
 * touches the network.
 */
export function createBackend(deps: BackendDeps): BackendServices & { priceClient: PriceClient } {
  const status = createStore<BackendStatus>({ available: deps.config !== null });
  const monitor = createBackendMonitor({ status, nowMs: deps.nowMs });
  const { config } = deps;
  const unavailable = { ok: false, reason: 'unavailable' } as const;

  const send =
    config === null
      ? () => Promise.resolve(unavailable)
      : monitor.wrap(
          createSender({
            origin: config.origin,
            protection: deps.protection,
            fetch: deps.fetch,
            nowSeconds: deps.nowSeconds,
          }),
        );
  const flags = (since: string | undefined) => fetchFlags(send, since);
  const health = singleFlight(
    (): Promise<HealthResult> =>
      config === null
        ? Promise.resolve({ kind: 'error' })
        : checkHealth({ origin: config.origin, fetch: deps.fetch, nowMs: deps.nowMs }),
    () => 'health',
  );

  return {
    status,
    host: config === null ? null : config.origin.replace(/^https?:\/\//, ''),
    verdict: (query) => requestVerdict(send, query),
    risk: (query) => requestRisk(send, query),
    approvals: singleFlight(
      (query) => requestApprovals(send, query),
      (query) =>
        `${String(query.chainId)}|${query.owner.toLowerCase()}|${query.fromBlock.toString()}`,
    ),
    flags,
    vaultQueue: singleFlight(
      createQueueCache({ run: (query) => requestVaultQueue(send, query), nowMs: deps.nowMs }),
      (query) => [query.chainId, query.safe, query.delay, query.fromNonce].join('|').toLowerCase(),
    ),
    vaultWatch: (vault) => requestVaultWatch(send, vault),
    registerPush: (input) => registerPushToken(send, input),
    watchVault: (input) => watchVault(send, input),
    phishing: createPhishingState({
      source: createPhishingSource(send),
      bundled: deps.bundledPhishing,
    }),
    health,
    answeredRecently: () => monitor.answeredRecently(),
    probe: () =>
      probeBackend({
        health,
        confirm: () => flags(undefined),
        report: (result) => {
          monitor.healthChecked(result);
        },
        unavailable: !status.get().available,
      }),
    priceClient: {
      list: () => fetchPrices(send),
      history: (query) => {
        // Prices exist for mainnets only; a testnet token has none and must not be asked about.
        const chain = supportedChains.find((entry) => entry.id === query.chainId);
        return chain?.mode === 'mainnet'
          ? fetchHistory(send, query)
          : Promise.resolve({ ok: false, reason: 'rejected' });
      },
    },
  };
}

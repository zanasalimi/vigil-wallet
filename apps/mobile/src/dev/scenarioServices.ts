import { type Address } from 'viem';

import { emptyInstallFlags } from '../alerts/cache';
import { createFeedHealth } from '../alerts/freshness';
import type { PushSchedule } from '../push/schedule';
import type { AlertServices } from '../alerts/services';
import type { AlertsData } from '../alerts/types';
import { emptyAlerts } from '../alerts/types';
import type { ApprovalsPage, ApprovalRecord, SpenderRisk } from '../approvals/types';
import type { BackendServices } from '../api/backend';
import type { BackendStatus } from '../api/monitor';
import type { PriceSnapshot } from '../prices/prices';
import { supportedChains } from '../chains/chains';
import { createProtectionSource } from '../protection/source';
import type { ChainAccess } from '../rpc/access';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import type { WalletId } from '../signing/signer';
import type { VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import type { VaultsService } from '../vaultbook/service';
import type { WalletConnectGateway } from '../walletconnect/gateway';
import type { WalletServices } from '../wallet/services';
import { defaultSettings, type WalletSettings } from '../wallet/settings';
import {
  kitAlerts,
  kitApprovalLog,
  kitContacts,
  kitGrants,
  kitPrices,
  kitSent,
  kitSessions,
  kitVaults,
  blockNumber,
} from './kitScenario';
import { scenarioReader } from './scenarioReader';

const refusal = 'The kit scenario is on, so nothing can be signed. Turn it off to sign.';
const wrapped = new WeakSet<WalletServices>();

export function isScenarioServices(services: WalletServices): boolean {
  return wrapped.has(services);
}

const refusedSigner = (real: TransactionSigner): TransactionSigner => ({
  accounts: () => real.accounts(),
  requestSignature: () => Promise.resolve({ kind: 'blocked', reasons: [refusal] }),
});

const refusedVaultSigner: VaultSigner = {
  signSafeTx: () => Promise.resolve({ kind: 'blocked', reasons: [refusal] }),
  signReplaceGuardian: () => Promise.resolve({ kind: 'blocked', reasons: [refusal] }),
  createVault: () => Promise.resolve({ kind: 'blocked', reasons: [refusal] }),
};

function scenarioAccess(real: ChainAccess, nowMs: () => number): ChainAccess {
  return {
    ...real,
    // Nothing that gates a signature is answered, so every signing read fails closed.
    signingPair: () => null,
    ensPair: () => null,
    display: (chain) => [scenarioReader(chain.id, nowMs), scenarioReader(chain.id, nowMs)],
    allDown: () => false,
  };
}

function scenarioPersona(
  account: Address,
  walletId: WalletId | undefined,
  nowMs: number,
): PersonaData {
  const alerts: AlertsData = { ...emptyAlerts, items: kitAlerts(nowMs, walletId) };
  return {
    ...emptyPersona,
    contacts: kitContacts,
    sent: kitSent(account, nowMs),
    approvalLog: kitApprovalLog(account, nowMs),
    backup: { phrase: { state: 'checked', atMs: nowMs }, file: null },
    guardianWords: { state: 'checked', atMs: nowMs },
    historyNoteSeen: true,
    feeNoteSeen: true,
    receiveBackupSheetSeen: true,
    alerts,
  };
}

// A fresh cache, health and no storage, filter or notifications: the real feed, its saved cache
// and the push registration are never read or written while the scenario's alerts are shown.
function scenarioAlerts(real: AlertServices): AlertServices {
  return {
    ...real,
    install: createStore(emptyInstallFlags),
    storage: null,
    health: createFeedHealth(),
    filter: null,
    notifications: null,
    wakes: null,
    pushSchedule: createStore<PushSchedule>({ nextAtMs: null }),
    vaultsOf: () => [],
  };
}

function approvalsPage(chainId: number, nowMs: number): ApprovalsPage {
  const grants = kitGrants.filter((grant) => grant.chainId === chainId);
  const approvals: ApprovalRecord[] = grants.map((grant, at) => ({
    token: grant.token,
    spender: grant.spender,
    standard: 'erc20',
    amount: grant.amount,
    tokenId: null,
    blockNumber: blockNumber - BigInt(at + 1),
    approvedAtMs: nowMs - grant.ageMs,
    tokenListed: true,
  }));
  const risk: SpenderRisk[] = grants.map((grant) => ({
    spender: grant.spender,
    level: grant.level,
    kind: 'contract',
    reasons: grant.reasons,
  }));
  return {
    approvals,
    risk,
    toBlock: blockNumber,
    headBlock: blockNumber,
    hasMore: false,
    riskComplete: true,
  };
}

function scenarioBackend(real: BackendServices, nowMs: () => number): BackendServices {
  return {
    ...real,
    status: createStore<BackendStatus>({ available: true }),
    // An empty, verified feed: the scenario's alerts are the only ones in play.
    flags: () =>
      Promise.resolve({
        ok: true,
        flags: [],
        pages: [],
        next: '0',
        watcherHead: [],
        simulation: [],
        restarted: false,
        complete: true,
      }),
    approvals: (query) =>
      Promise.resolve({ ok: true, page: approvalsPage(query.chainId, nowMs()) }),
  };
}

function scenarioGateway(account: Address, nowMs: () => number): WalletConnectGateway {
  let sessions = [...kitSessions(account, nowMs())];
  const listeners = new Set<() => void>();
  const changed = () => {
    listeners.forEach((listener) => {
      listener();
    });
  };
  return {
    pair: () => Promise.resolve({ ok: false, code: 'not_started' }),
    sessions: () => sessions,
    disconnect: (topic) => {
      sessions = sessions.filter((session) => session.topic !== topic);
      changed();
      return Promise.resolve();
    },
    endSessionsFor: () => Promise.resolve(),
    ready: () => true,
    waiting: () => [],
    handedOver: () => [],
    declineRequest: () => undefined,
    retryRead: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const mainnetSettings: WalletSettings = {
  ...defaultSettings,
  mode: 'mainnet',
  enabledChainIds: supportedChains.map((chain) => chain.id),
};

const cache = new WeakMap<WalletServices, WalletServices>();

/**
 * The same services with every read answered from the kit's fixtures and every way to sign
 * refused. The real persona, settings and prices are not touched: the scenario keeps its own
 * copies in memory, so turning it off brings back exactly what was there.
 */
export function withKitScenario(
  real: WalletServices,
  account: Address,
  walletId?: WalletId,
): WalletServices {
  const hit = cache.get(real);
  if (hit !== undefined) return hit;
  const nowMs = real.nowMs;
  const now = nowMs();
  const next: WalletServices = {
    ...real,
    access: scenarioAccess(real.access, nowMs),
    signer: refusedSigner(real.signer),
    vaultSigner: refusedVaultSigner,
    persona: createStore(scenarioPersona(account, walletId, now)),
    settings: createStore(mainnetSettings),
    prices: createStore<PriceSnapshot | null>(kitPrices(now)),
    priceClient: {
      ...real.priceClient,
      list: () => Promise.resolve({ ok: true, snapshot: kitPrices(nowMs()) }),
    },
    backend: scenarioBackend(real.backend, nowMs),
    alerts: scenarioAlerts(real.alerts),
    walletConnect: scenarioGateway(account, nowMs),
  };
  wrapped.add(next);
  cache.set(real, next);
  return next;
}

const stopped = { ok: false, reason: 'unavailable' } as const;

/** The vault lists from the kit's fixtures; every action that would move money is refused. */
export function withKitVaults(real: VaultsService): VaultsService {
  const forever = () => () => undefined;
  return {
    ...real,
    snapshot: () => Promise.resolve({ ok: true, value: kitVaults(Math.floor(Date.now() / 1000)) }),
    subscribe: forever,
    createVault: () => Promise.resolve(stopped),
    continueSetup: () => Promise.resolve(stopped),
    executeQueued: () => Promise.resolve(stopped),
    startWithdraw: () => Promise.resolve(stopped),
    startEarlyRelease: () => Promise.resolve(stopped),
    finishEarlyRelease: () => Promise.resolve(stopped),
    topUp: () => Promise.resolve(stopped),
    returnLeftover: () => Promise.resolve(stopped),
    stop: () => Promise.resolve(stopped),
    stopGuarding: () => Promise.resolve(stopped),
    removeReplaced: () => Promise.resolve(stopped),
    approveRelease: () => Promise.resolve(stopped),
  };
}

export const kitProtection = (nowMs: number) =>
  createProtectionSource({ level: 'protected', reasons: [], notices: [], checkedAtMs: nowMs });

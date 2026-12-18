import { approvalEventOf } from '../history/approvalEvent';
import { recordApproval } from '../store/persona';
import { ProjectIdMissingError } from './errors';
import type { SigningService } from '../signing/types';
import type { ShellSession, WalletConnectHooks } from '../shell/controller';
import type { AttachableGateway } from './gateway';
import {
  WalletConnectManager,
  type ManagerUi,
  type SignerRef,
  type WalletKitPort,
} from './manager';
import type { PhishingList } from './phishing';
import { createPersonaSection } from './personaSection';
import type { PersonaStorage, Scheduler } from './personaStorage';
import type { TokenGateway } from './requests';

export interface WalletConnectRuntimeDeps {
  gateway: AttachableGateway;
  createKit(storage: PersonaStorage): Promise<WalletKitPort>;
  checkPairingUri(uri: string): { ok: boolean };
  isOnline(): boolean;
  nowSeconds(): number;
  scheduler: Scheduler;
  phishing(): PhishingList;
  knownDomains: readonly string[];
  /** The wallets of the unlocked persona that can sign, with their ids. */
  accounts(): Promise<readonly SignerRef[]>;
  signing: SigningService;
  tokens(session: ShellSession): TokenGateway;
  ui: ManagerUi;
  pairingTimeoutMs: number;
}

/**
 * Builds the WalletConnect manager for each unlocked persona, hands it to the gateway the
 * scanner uses, and takes it away again on lock. Nothing of one persona stays for the next.
 */
export function createWalletConnectRuntime(deps: WalletConnectRuntimeDeps): WalletConnectHooks {
  let current: {
    manager: WalletConnectManager;
    ready: Promise<void>;
    state: { stopped: boolean; settled: boolean };
  } | null = null;
  // The previous persona's client may still be shutting down; the next one starts after it.
  let previous: Promise<void> = Promise.resolve();

  return {
    start(session) {
      const manager = new WalletConnectManager({
        createKit: (storage) => deps.createKit(storage),
        checkPairingUri: (uri) => deps.checkPairingUri(uri),
        isOnline: () => deps.isOnline(),
        nowSeconds: () => deps.nowSeconds(),
        scheduler: deps.scheduler,
        storageClock: () => deps.scheduler.nowMs(),
        network: () => {
          const { mode, enabledChainIds } = session.settings.get();
          return { mode, enabledChainIds: new Set(enabledChainIds) };
        },
        phishing: () => deps.phishing(),
        knownDomains: deps.knownDomains,
        signers: () => deps.accounts(),
        signing: deps.signing,
        onApproval: (account, note) => {
          session.persona.set((data) =>
            recordApproval(data, approvalEventOf(account, note, deps.scheduler.nowMs())),
          );
        },
        tokens: deps.tokens(session),
        ui: deps.ui,
        pairingTimeoutMs: deps.pairingTimeoutMs,
      });
      const state = { stopped: false, settled: false };
      let usable = false;
      let notConfigured = false;
      const ready = (async () => {
        try {
          await previous;
          // Locked while waiting for the last client to go: no client is built at all.
          if (state.stopped) return;
          await manager.start(createPersonaSection(session.persona, () => session.flush()));
          usable = true;
          // Sessions from before wallets were listed are bound now, and ones whose wallet is gone end.
          await manager.reconcile();
        } catch (error) {
          notConfigured = error instanceof ProjectIdMissingError;
          // Pairing then answers "unreachable"; the wallet itself is unaffected.
        }
      })();
      // A link that opens the app right after unlock waits for the client instead of failing.
      deps.gateway.attach({
        control: manager,
        async pairAndWait(uri) {
          await ready;
          if (usable) return manager.pairAndWait(uri);
          return { ok: false, code: notConfigured ? 'chain_unsupported' : 'not_started' };
        },
      });
      void ready.then(() => {
        state.settled = true;
      });
      current = { manager, ready, state };
      return ready;
    },
    async flush() {
      await current?.manager.flush();
    },
    async stop() {
      const running = current;
      current = null;
      deps.gateway.attach(null);
      if (running === null) return;
      running.state.stopped = true;
      if (running.state.settled) {
        await running.manager.stop();
        previous = running.manager.released();
        return;
      }
      // The client is still being built, which can reach the network. The lock does not wait for
      // it: the client is stopped and destroyed the moment it exists, and nothing sees it before.
      previous = running.ready
        .then(() => running.manager.stop())
        .then(() => running.manager.released())
        .catch(() => undefined);
    },
  };
}

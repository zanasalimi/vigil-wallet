import type { WalletId } from '../../modules/signer';
import { SessionGoneError } from './errors';
import type { ApprovalNote, SigningService } from '../signing/types';
import type { NetworkContext } from './chains';
import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import type { PhishingList } from './phishing';
import { sanitizeDappText } from './sanitize';
import {
  assessProposal,
  buildApproval,
  type ApprovedNamespaces,
  type ProposalAssessment,
  type ProposalInput,
} from './proposal';
import {
  lockDecline,
  RequestCoordinator,
  type RequestPresenter,
  type RpcResponse,
  type SessionRequest,
  type SessionView,
  type TokenGateway,
  type WaitingRead,
} from './requests';

export interface ActiveSession {
  topic: string;
  /** Unix seconds. */
  expiry: number;
  chains: number[];
  account: string;
  /** What the dapp called its own URL. Untrusted: never shown or used to name the session. */
  peerUrl: string;
  /** What the dapp calls itself. Untrusted: shown only as a self-declared name, never as identity. */
  peerName?: string;
}

export interface ProposalEvent {
  id: number;
  proposal: ProposalInput;
}

/**
 * The slice of the WalletConnect client this module uses. The real client is wrapped to this
 * shape in one place, so everything else is testable and the client's own storage can never
 * be reached through it.
 */
export interface WalletKitPort {
  on(event: 'proposal', handler: (payload: ProposalEvent) => void): () => void;
  on(event: 'request', handler: (payload: SessionRequest) => void): () => void;
  on(
    event: 'ended',
    handler: (payload: { topic: string; reason: 'deleted' | 'expired' }) => void,
  ): () => void;
  pair(uri: string): Promise<void>;
  approveSession(input: {
    id: number;
    namespaces: ApprovedNamespaces;
  }): Promise<{ topic: string; expiry: number }>;
  rejectSession(id: number): Promise<void>;
  respond(topic: string, id: number, response: RpcResponse): Promise<void>;
  disconnect(topic: string): Promise<void>;
  activeSessions(): ActiveSession[];
  /**
   * Every request the client holds without an answer, including the ones it keeps back until the
   * one before has been answered, and the ones it restored from storage.
   */
  pendingRequests(): { topic: string; id: number }[];
  /**
   * Removes a request from the client's own store without answering it, so the next one is
   * delivered. Local only: nothing is sent to the relay.
   */
  discardRequest(topic: string, id: number): Promise<void>;
  /** Calls the handler each time the relay connects, until the returned function is called. */
  onRelayConnected(handler: () => void): () => void;
  emitChainChanged(topic: string, chainId: number): Promise<void>;
  destroy(): Promise<void>;
}

/** A wallet that can sign, as the signer lists it right now. */
export interface SignerRef {
  walletId: WalletId;
  address: string;
}

/** The person picks a wallet, never an address: the address is read back from the signer's own list. */
export type ReviewResult = { decision: 'approve'; walletId: WalletId } | { decision: 'cancel' };

export interface ManagerUi extends RequestPresenter {
  /** Resolves with the user's decision; a blocked assessment can only be closed. */
  reviewProposal(assessment: ProposalAssessment, proposal: ProposalInput): Promise<ReviewResult>;
  /** Sites whose requests were still waiting when the wallet locked. Shown after the next unlock. */
  declinedOnLock(domains: readonly string[], unnamed?: number): void;
  /**
   * Shown from the moment a code is paired until the app's proposal arrives, so the wait has a
   * face. `onCancel` is the user's choice to drop the app; the returned function ends the card.
   */
  checkingApp?(onCancel: () => void): () => void;
}

export type PairingFailure =
  | 'invalid_link'
  | 'dapp_no_response'
  | 'offline'
  | 'relay_unreachable'
  | 'not_started'
  | 'chain_unsupported';
export type PairingResult = { ok: true } | { ok: false; code: PairingFailure };

export interface ManagerDeps {
  /** Creates the client on the given storage. Called once per unlock. */
  createKit(storage: PersonaStorage): Promise<WalletKitPort>;
  /** The Rust parser, through the JavaScript-visible surface of the core. */
  checkPairingUri(uri: string): { ok: boolean };
  isOnline(): boolean;
  nowSeconds(): number;
  scheduler: Scheduler;
  storageClock(): number;
  network(): NetworkContext;
  phishing(): PhishingList;
  knownDomains: readonly string[];
  /** The wallets that can sign now. Read again for every proposal and every request. */
  signers(): Promise<readonly SignerRef[]>;
  signing: SigningService;
  onApproval?: (account: string, note: ApprovalNote) => void;
  tokens: TokenGateway;
  ui: ManagerUi;
  pairingTimeoutMs: number;
}

export interface SessionSummary {
  topic: string;
  domain: string;
  account: string;
  /** The wallet the session was approved for, or null when it cannot be told. */
  walletId: WalletId | null;
  chains: readonly number[];
  /** Verify confirmed the domain shown, so the list may mark it. Records older than the field are not. */
  verified: boolean;
  connectedAt: number;
  lastUsedAt: number;
  /** The dapp's own name for itself, cleaned for display. Not verified. */
  claimedName?: string;
}

interface SessionRecord {
  /** The wallet this session is bound to. Absent in records written before wallets were listed. */
  walletId?: WalletId;
  domain: string;
  verified: boolean;
  /** Absent in records written before both hosts were kept. */
  verifiedHost?: string | null;
  claimedHost?: string | null;
  connectedAt: number;
  lastUsedAt: number;
}

const claimedNameLimit = 60;

/** The name a dapp gives itself, or nothing when it is empty or only repeats the verified domain. */
function claimedNameOf(
  peerName: string | undefined,
  domain: string | undefined,
): { claimedName?: string } {
  if (peerName === undefined) return {};
  const name = sanitizeDappText(peerName, claimedNameLimit);
  return name === '' || name.toLowerCase() === domain?.toLowerCase() ? {} : { claimedName: name };
}

// Not a client key: the app's own record of when sessions began and were last used.
const recordsKey = 'vigil@1:sessions';

/** How long the declines sent on lock get to leave before the client is destroyed regardless. */
const drainBoundMs = 2_000;

// A request left over from before the last lock is declined again when the relay was out of reach.
const restoredRetryMs = 5_000;
const restoredAttempts = 5;

const requestKey = (topic: string, id: number): string => `${topic}:${String(id)}`;

/**
 * Owns the WalletConnect client of the unlocked persona. It exists only between `start` and
 * `stop`, which the lock flow calls, so no WalletConnect state is in memory while locked.
 */
export class WalletConnectManager {
  private storage: PersonaStorage | null = null;
  private kit: WalletKitPort | null = null;
  private coordinator: RequestCoordinator | null = null;
  private unsubscribe: (() => void)[] = [];
  private records: Record<string, SessionRecord> = {};
  private proposalWaiters: (() => void)[] = [];
  /** Set when the user dropped an app while it was being checked: its proposal is refused unseen. */
  private refuseNextProposal = false;
  private shutdown: Promise<void> = Promise.resolve();
  /** Requests the client restored from storage: the wallet locked while they were waiting. */
  private restored = new Set<string>();
  /** The restored requests whose decline has not gone through yet. */
  private undeclined = new Map<string, { topic: string; id: number }>();
  /** Outlives start and stop: screens subscribe once and see every persona's sessions come and go. */
  private sessionListeners = new Set<() => void>();

  constructor(private readonly deps: ManagerDeps) {}

  async start(section: PersonaSection): Promise<void> {
    if (this.kit !== null) throw new Error('already_started');
    const storage = new PersonaStorage(section, this.deps.scheduler, () =>
      this.deps.storageClock(),
    );
    this.storage = storage;
    this.records = (await storage.getItem<Record<string, SessionRecord>>(recordsKey)) ?? {};
    const kit = await this.deps.createKit(storage);
    this.kit = kit;
    this.coordinator = new RequestCoordinator({
      nowSeconds: () => this.deps.nowSeconds(),
      signerFor: (session) => this.signerFor(session),
      sessions: {
        get: (topic) => this.view(topic),
        switchChain: (topic, chainId) => this.switchChain(topic, chainId),
      },
      network: () => this.deps.network(),
      phishing: () => this.deps.phishing(),
      endSession: (topic) => this.disconnect(topic),
      respond: (topic, id, response) => this.answer(kit, topic, id, response),
      signing: this.deps.signing,
      ...(this.deps.onApproval === undefined ? {} : { onApproval: this.deps.onApproval }),
      presenter: this.deps.ui,
      tokens: this.deps.tokens,
    });
    this.coordinator.onWaitingChange(() => {
      this.notifySessionsChanged();
    });
    // The client's own list, read before it can hand any request to the app. Whatever it holds
    // here was waiting when the wallet last locked, and its dapp was told no then or is told no
    // now. A request that reached the client during start-up could land in this list as well: the
    // client does not process relay messages until it has finished starting, and checking the
    // dapp's origin takes a network round trip, so this is not expected. If it does, the dapp
    // gets a refusal, nothing is signed and no notice is raised, which is the safe way to be wrong.
    for (const { topic, id } of kit.pendingRequests()) {
      this.restored.add(requestKey(topic, id));
      this.undeclined.set(requestKey(topic, id), { topic, id });
      void this.declineRestored(kit, topic, id, 1);
    }
    // A request that could not be declined offline would hold up the client's one-at-a-time
    // queue, and with it every later request, so each connection tries again.
    const stopWatching = kit.onRelayConnected(() => {
      for (const { topic, id } of [...this.undeclined.values()]) {
        void this.declineRestored(kit, topic, id, restoredAttempts);
      }
    });
    this.unsubscribe = [
      stopWatching,
      kit.on('proposal', (event) => void this.onProposal(kit, event)),
      kit.on('request', (request) => {
        if (this.restored.has(requestKey(request.topic, request.id))) return;
        void this.touch(request.topic);
        this.coordinator?.handle(request);
      }),
      kit.on('ended', ({ topic }) => void this.onEnded(topic)),
    ];
  }

  /**
   * Called on lock. Everything local finishes here: the persona is detached, requests are
   * declined and the storage is flushed and released. Nothing waits for the network, so the
   * wallet can lock the moment this returns; `released` covers the rest.
   */
  async stop(): Promise<void> {
    const { kit, storage, restored, records } = this;
    this.kit = null;
    this.storage = null;
    this.records = {};
    this.proposalWaiters = [];
    this.restored = new Set();
    this.undeclined = new Map();
    this.unsubscribe.forEach((off) => {
      off();
    });
    this.unsubscribe = [];
    const coordinator = this.coordinator;
    const declined = coordinator?.close() ?? [];
    // The client emits one request at a time and holds the rest back in its own store, so the
    // coordinator never saw them. They are declined too, or the dapp is left waiting.
    const held = this.declineHeld(kit, coordinator, declined, restored, records);
    this.coordinator = null;
    if (declined.length + held.unnamed > 0) this.deps.ui.declinedOnLock(declined, held.unnamed);
    // Whatever the client writes while it shuts down is dropped: the vault locks right after
    // this, and the next unlock fetches anything that was missed again from the relay. That
    // includes the client's note that a request was answered, so the request comes back on the
    // next start and is declined again, which is also what covers an answer that never left.
    this.shutdown = this.shutDownClient(coordinator, kit, held.replies);
    try {
      await storage?.flush();
    } finally {
      storage?.dispose();
    }
  }

  /**
   * Resolves once the client of the last `stop` is destroyed. A new client waits for it, so two
   * of them never hold relay connections at once.
   */
  released(): Promise<void> {
    return this.shutdown;
  }

  private async shutDownClient(
    coordinator: RequestCoordinator | null,
    kit: WalletKitPort | null,
    held: Promise<void>[],
  ): Promise<void> {
    try {
      // The declines should reach the relay, but an unreachable relay must not hold the client.
      await this.withinBound(Promise.all([coordinator?.drain(), ...held]).then(() => undefined));
    } catch {
      // Nothing to do: the client is destroyed either way.
    }
    try {
      await kit?.destroy();
    } catch {
      // The relay connection may already be gone.
    }
  }

  private declineHeld(
    kit: WalletKitPort | null,
    coordinator: RequestCoordinator | null,
    declined: string[],
    restored: ReadonlySet<string>,
    records: Readonly<Record<string, SessionRecord>>,
  ): { replies: Promise<void>[]; unnamed: number } {
    const replies: Promise<void>[] = [];
    let unnamed = 0;
    for (const { topic, id } of kit?.pendingRequests() ?? []) {
      if (coordinator === null || coordinator.hasReceived(topic, id)) continue;
      if (restored.has(requestKey(topic, id))) continue;
      // A session with no record has no host the wallet vouches for, so the request is counted
      // and nobody is named.
      const domain = records[topic]?.domain;
      if (domain === undefined) unnamed += 1;
      else declined.push(domain);
      if (kit !== null)
        replies.push(this.answer(kit, topic, id, lockDecline).catch(() => undefined));
    }
    return { replies, unnamed };
  }

  /**
   * Answers a request. When its session no longer exists there is nobody to answer and the client
   * would keep the request forever, holding back every request after it, so it is removed instead.
   */
  private async answer(
    kit: WalletKitPort,
    topic: string,
    id: number,
    response: RpcResponse,
  ): Promise<void> {
    try {
      await kit.respond(topic, id, response);
    } catch (error) {
      if (!(error instanceof SessionGoneError)) throw error;
      await kit.discardRequest(topic, id).catch(() => undefined);
    }
  }

  private async declineRestored(
    kit: WalletKitPort,
    topic: string,
    id: number,
    attempt: number,
  ): Promise<void> {
    try {
      await this.answer(kit, topic, id, lockDecline);
      this.undeclined.delete(requestKey(topic, id));
    } catch {
      // The relay may still be out of reach. The request stays in storage until it takes the answer.
      if (attempt >= restoredAttempts) return;
      this.deps.scheduler.after(restoredRetryMs, () => {
        if (this.kit === kit) void this.declineRestored(kit, topic, id, attempt + 1);
      });
    }
  }

  private async withinBound(work: Promise<void>): Promise<void> {
    let cancel: () => void = () => undefined;
    const bound = new Promise<void>((resolve) => {
      cancel = this.deps.scheduler.after(drainBoundMs, resolve);
    });
    try {
      await Promise.race([work, bound]);
    } finally {
      cancel();
    }
  }

  /** Flushes pending writes without stopping, for when the app moves to the background. */
  async flush(): Promise<void> {
    await this.storage?.flush();
  }

  async pair(uri: string): Promise<PairingResult> {
    if (this.kit === null) return { ok: false, code: 'not_started' };
    if (!this.deps.checkPairingUri(uri).ok) return { ok: false, code: 'invalid_link' };
    if (!this.deps.isOnline()) return { ok: false, code: 'offline' };
    try {
      await this.kit.pair(uri);
    } catch {
      return { ok: false, code: 'relay_unreachable' };
    }
    return { ok: true };
  }

  /** Pairs and waits for the dapp's proposal; a proposal that never comes is `dapp_no_response`. */
  async pairAndWait(uri: string): Promise<PairingResult> {
    this.refuseNextProposal = false;
    const arrival = new Promise<void>((resolve) => this.proposalWaiters.push(resolve));
    let cancelTimeout: () => void = () => undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      cancelTimeout = this.deps.scheduler.after(this.deps.pairingTimeoutMs, () => {
        resolve('timeout');
      });
    });
    const paired = await this.pair(uri);
    if (!paired.ok) {
      cancelTimeout();
      return paired;
    }
    let cancelled: () => void = () => undefined;
    const dropped = new Promise<'cancelled'>((resolve) => {
      cancelled = () => {
        resolve('cancelled');
      };
    });
    const dismiss =
      this.deps.ui.checkingApp?.(() => {
        // The proposal has not come yet, so the refusal waits for it.
        this.refuseNextProposal = true;
        cancelled();
      }) ?? (() => undefined);
    const first = await Promise.race([arrival.then(() => 'proposal' as const), timeout, dropped]);
    cancelTimeout();
    dismiss();
    return first === 'timeout' ? { ok: false, code: 'dapp_no_response' } : { ok: true };
  }

  sessions(): SessionSummary[] {
    const kit = this.kit;
    if (kit === null) return [];
    return kit.activeSessions().map((session) => {
      const record = this.records[session.topic];
      return {
        topic: session.topic,
        domain: record?.domain ?? 'unknown',
        account: session.account,
        walletId: record?.walletId ?? null,
        chains: session.chains,
        verified: record?.verified === true && (record.verifiedHost ?? null) !== null,
        connectedAt: record?.connectedAt ?? 0,
        lastUsedAt: record?.lastUsedAt ?? record?.connectedAt ?? 0,
        ...claimedNameOf(session.peerName, record?.domain),
      };
    });
  }

  /** Requests still reading the network, which the connected apps list shows as waiting. */
  waiting(): readonly WaitingRead[] {
    return this.coordinator?.waiting() ?? [];
  }

  /** Requests whose read finished and whose sheet opened, newest last. */
  handedOver(): readonly string[] {
    return this.coordinator?.handedOver() ?? [];
  }

  /** The user chose to run the pending chain read again. */
  retryRead(topic: string, id: number): void {
    this.coordinator?.retry(topic, id);
  }

  /** The user chose to stop waiting on one request. */
  declineRequest(topic: string, id: number): void {
    this.coordinator?.decline(topic, id);
  }

  /** Calls the listener whenever the list from `sessions()` may have changed. */
  onSessionsChanged(listener: () => void): () => void {
    this.sessionListeners.add(listener);
    return () => {
      this.sessionListeners.delete(listener);
    };
  }

  async disconnect(topic: string): Promise<void> {
    // Without the client nothing reaches the relay, and the session would come back on unlock.
    if (this.kit === null) throw new Error('WalletConnect is not running');
    await this.kit.disconnect(topic);
    await this.forget(topic);
  }

  async disconnectAll(): Promise<void> {
    if (this.kit === null) throw new Error('WalletConnect is not running');
    // One app that cannot be reached does not keep the others connected.
    const results = await Promise.allSettled(
      this.kit.activeSessions().map(({ topic }) => this.disconnect(topic)),
    );
    const failed = results.find((result) => result.status === 'rejected');
    if (failed !== undefined) throw failed.reason;
  }

  /**
   * The wallet a session may sign with right now: the one it was approved for, if the signer still
   * lists it as able to sign and it still has the session's address. Anything else means the session is gone.
   */
  private async signerFor(session: SessionView): Promise<WalletId | null | 'unavailable'> {
    if (session.walletId === null) return null;
    const signers = await this.readSigners();
    if (signers === null) return 'unavailable';
    const held = signers.find((candidate) => candidate.walletId === session.walletId);
    return held?.address.toLowerCase() === session.account.toLowerCase() ? held.walletId : null;
  }

  /**
   * The signer's list, read again once when the first read fails. Null means it could not be read: that
   * is not the same as a wallet being gone, so callers must not end a session on it.
   */
  private async readSigners(): Promise<readonly SignerRef[] | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.deps.signers();
      } catch {
        // Read once more; a second failure leaves the answer unknown.
      }
    }
    return null;
  }

  /** Sessions bound to a wallet, for the removal dialog's count. */
  sessionsFor(walletId: WalletId): SessionSummary[] {
    return this.sessions().filter((session) => session.walletId === walletId);
  }

  /**
   * Ends every session of a wallet on this phone before the wallet goes. The relay is told on a best
   * effort basis; the local record goes either way, so a request that still arrives finds no session.
   */
  async endSessionsFor(walletId: WalletId): Promise<void> {
    const kit = this.kit;
    if (kit === null) return;
    for (const session of this.sessionsFor(walletId)) {
      await kit.disconnect(session.topic).catch(() => undefined);
      await this.forget(session.topic);
    }
  }

  /**
   * Binds sessions made before wallets were listed to the signing wallet that holds their address, and
   * ends the ones no wallet holds or whose wallet is no longer listed as able to sign.
   */
  async reconcile(): Promise<void> {
    const kit = this.kit;
    if (kit === null) return;
    const signers = await this.readSigners();
    // An unreadable list says nothing about the wallets, so every session stays as it is.
    if (signers === null) return;
    for (const session of kit.activeSessions()) {
      const record = this.records[session.topic];
      if (record === undefined) continue;
      const bound =
        record.walletId === undefined
          ? signers.find((signer) => signer.address.toLowerCase() === session.account.toLowerCase())
          : signers.find((signer) => signer.walletId === record.walletId);
      if (bound?.address.toLowerCase() !== session.account.toLowerCase()) {
        await kit.disconnect(session.topic).catch(() => undefined);
        await this.forget(session.topic);
      } else if (record.walletId === undefined) {
        await this.record(session.topic, { ...record, walletId: bound.walletId });
      }
    }
  }

  private view(topic: string): SessionView | undefined {
    const session = this.kit?.activeSessions().find((candidate) => candidate.topic === topic);
    // A session with no record was never confirmed by Verify. The URL the dapp claims for itself
    // is not a substitute, so its requests are refused rather than shown under a name it chose.
    const record = this.records[topic];
    if (session === undefined || record === undefined) return undefined;
    return {
      topic,
      domain: record.domain,
      account: session.account,
      walletId: record.walletId ?? null,
      chains: session.chains,
      verified: record.verified,
      verifiedHost: record.verifiedHost ?? null,
      claimedHost: record.claimedHost ?? null,
    };
  }

  private async switchChain(topic: string, chainId: number): Promise<void> {
    const session = this.kit?.activeSessions().find((candidate) => candidate.topic === topic);
    if (this.kit === null || session === undefined) return;
    await this.kit.emitChainChanged(topic, chainId);
  }

  private async onProposal(kit: WalletKitPort, event: ProposalEvent): Promise<void> {
    this.proposalWaiters.splice(0).forEach((resolve) => {
      resolve();
    });
    if (this.refuseNextProposal) {
      this.refuseNextProposal = false;
      await kit.rejectSession(event.id).catch(() => undefined);
      return;
    }
    const signers = (await this.readSigners()) ?? [];
    const assessment = assessProposal(event.proposal, {
      now: this.deps.nowSeconds(),
      phishing: this.deps.phishing(),
      knownDomains: this.deps.knownDomains,
      network: this.deps.network(),
      signingAccounts: signers.map((signer) => signer.address),
    });
    const review = await this.deps.ui.reviewProposal(assessment, event.proposal);
    // The outcome is rechecked here: the screen cannot approve what the assessment blocked.
    if (review.decision !== 'approve' || assessment.outcome === 'blocked') {
      await kit.rejectSession(event.id).catch(() => undefined);
      return;
    }
    try {
      const signer = signers.find((candidate) => candidate.walletId === review.walletId);
      // Only a wallet the signer lists as able to sign can be approved; nothing else names an account.
      if (signer === undefined) throw new Error('wallet');
      const namespaces = buildApproval(assessment, signer.address);
      const approved = await kit.approveSession({ id: event.id, namespaces });
      const now = this.deps.nowSeconds();
      await this.record(approved.topic, {
        walletId: signer.walletId,
        domain: assessment.host ?? 'unknown',
        verified: event.proposal.verify.validation === 'VALID',
        verifiedHost: assessment.verifiedHost,
        claimedHost: assessment.claimedHost,
        connectedAt: now,
        lastUsedAt: now,
      });
      this.deps.ui.toast('session_connected', assessment.host ?? 'unknown');
    } catch {
      this.deps.ui.toast('connect_failed', assessment.host ?? 'unknown');
      await kit.rejectSession(event.id).catch(() => undefined);
    }
  }

  private async onEnded(topic: string): Promise<void> {
    const domain = this.records[topic]?.domain;
    // The client drops these itself on a delete, but not on an expiry or after a restart, and a
    // request left behind would block the queue.
    const kit = this.kit;
    for (const held of kit?.pendingRequests() ?? []) {
      if (kit !== null && held.topic === topic)
        void kit.discardRequest(topic, held.id).catch(() => undefined);
    }
    await this.forget(topic);
    if (domain !== undefined) this.deps.ui.toast('session_disconnected', domain);
  }

  private async touch(topic: string): Promise<void> {
    const record = this.records[topic];
    if (record === undefined) return;
    await this.record(topic, { ...record, lastUsedAt: this.deps.nowSeconds() });
  }

  private async record(topic: string, record: SessionRecord): Promise<void> {
    this.records = { ...this.records, [topic]: record };
    await this.storage?.setItem(recordsKey, this.records);
    this.notifySessionsChanged();
  }

  private async forget(topic: string): Promise<void> {
    this.coordinator?.sessionEnded(topic);
    if (topic in this.records) {
      this.records = Object.fromEntries(
        Object.entries(this.records).filter(([existing]) => existing !== topic),
      );
      await this.storage?.setItem(recordsKey, this.records);
    }
    this.notifySessionsChanged();
  }

  private notifySessionsChanged(): void {
    this.sessionListeners.forEach((listener) => {
      listener();
    });
  }
}

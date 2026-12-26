import { getAddress, isAddress, isAddressEqual, stringToHex } from 'viem';

import type { WalletId } from '../../modules/signer';
import type { ApprovalNote, ReadRetry, SigningOutcome, SigningService } from '../signing/types';
import {
  chainName,
  chainStatus,
  parseEip155Chain,
  parseHexChainId,
  type ChainStatus,
  type NetworkContext,
} from './chains';
import type { PhishingList } from './phishing';
import { routeMethod, rpcCodes } from './methods';
import { formatTokenDetail } from '../money/amount';
import { approvedCopy } from './copy';
import { sanitizeDappText } from './sanitize';

export interface SessionRequest {
  topic: string;
  id: number;
  /** CAIP-2 chain the dapp addressed, `eip155:<id>`. */
  chainId: string;
  method: string;
  params: unknown;
  /** Unix seconds after which the dapp no longer waits for an answer. */
  expiryTimestamp?: number;
  /** What Verify says about the dapp at the time of this request, when the client reports it. */
  verify?: { validation: 'VALID' | 'INVALID' | 'UNKNOWN'; isScam: boolean };
}

export interface SessionView {
  topic: string;
  /** Lowercase host that identified the dapp when the session was approved. */
  domain: string;
  account: string;
  /** The wallet the session was approved for. Null when it cannot be told, which ends the session at its next request. */
  walletId: WalletId | null;
  chains: readonly number[];
  /** Verify confirmed the dapp's origin when the session was approved. */
  verified: boolean;
  /** The host Verify confirmed and the one the dapp claimed. Both are rechecked on every request. */
  verifiedHost: string | null;
  claimedHost: string | null;
}

export type RpcResponse = { result: unknown } | { error: { code: number; message: string } };

export type RefusalCode =
  | 'eth_sign_refused'
  | 'old_typed_data_refused'
  | 'chain_unsupported'
  | 'mainnet_off'
  | 'account_not_connected'
  | 'contract_creation_refused'
  | 'chain_mismatch'
  | 'method_unsupported'
  | 'site_flagged'
  | 'chain_not_in_session'
  | 'request_invalid'
  | 'network_unreachable'
  | 'sources_disagree'
  | 'would_fail'
  | 'limit_failed'
  | 'signing_unavailable'
  | 'send_failed'
  | 'request_failed';

export interface RefusalInfo {
  code: RefusalCode;
  method: string;
  domain: string;
  chainId?: number;
  /** The account the request named, so the sheet can say whose signature was asked for. */
  account?: string;
  /** What a blind signature would have signed, as the app sent it; shown shortened and never trusted. */
  signed?: string;
}

export type ToastCode =
  | 'session_connected'
  | 'connect_failed'
  | 'session_disconnected'
  | 'network_switched'
  | 'request_expired'
  | 'request_timed_out'
  | 'request_rate_limited';

export type WatchAssetPrompt =
  | {
      kind: 'listed';
      domain: string;
      chainId: number;
      symbol: string;
      /** The contract's own name when it differs from the symbol, bounded and made safe to draw. */
      name?: string;
      address: string;
      decimals: number;
    }
  | {
      kind: 'symbol_mismatch';
      domain: string;
      chainId: number;
      /** The name on the token list, which is what the token will be called. */
      symbol: string;
      name?: string;
      claimedSymbol: string;
      address: string;
      decimals: number;
    }
  | {
      kind: 'unlisted';
      domain: string;
      chainId: number;
      symbol: string;
      name?: string;
      address: string;
      decimals: number;
    };

export interface RequestPresenter {
  /** Informational sheet with no confirm control. Resolves when the user dismisses it. */
  showRefusal(info: RefusalInfo): Promise<void>;
  confirmWatchAsset(prompt: WatchAssetPrompt): Promise<'add' | 'cancel'>;
  toast(code: ToastCode, domain: string, detail?: string): void;
  /** An approval the app asked for was granted; `amount` reads "up to 100 USDC" when it is known. */
  approved?(info: { domain: string; amount: string | null }): void;
}

/** What `wallet_watchAsset` needs from the wallet's token data. */
export interface TokenGateway {
  /** Symbol and decimals read from the contract, or null when it is not a token contract. */
  onChainInfo(
    chainId: number,
    address: string,
  ): Promise<{ symbol: string; decimals: number; name?: string } | null>;
  /** The token's entry on a known list, or null. */
  listedToken(chainId: number, address: string): Promise<{ symbol: string } | null>;
  add(chainId: number, address: string, hidden: boolean): Promise<void>;
}

export interface CoordinatorDeps {
  nowSeconds(): number;
  /** Milliseconds, for how long a request has been waiting on the network. Defaults to the clock. */
  nowMs?(): number;
  /** How long the phase before the signing sheet may last. Defaults to 30 seconds. */
  preSheetTimeoutMs?: number;
  /** The wallet this session may sign with now, or null when it is gone from the list or no longer holds the address. */
  signerFor(session: SessionView): Promise<WalletId | null | 'unavailable'>;
  sessions: {
    get(topic: string): SessionView | undefined;
    switchChain(topic: string, chainId: number): Promise<void>;
  };
  network(): NetworkContext;
  /** Read at each request: a site can be listed after the user connected. */
  phishing(): PhishingList;
  /** Ends the session on both sides and forgets it. */
  endSession(topic: string): Promise<void>;
  respond(topic: string, id: number, response: RpcResponse): Promise<void>;
  signing: SigningService;
  /** Where an approval a dapp asked for is noted for the Activity list; the account signed it. */
  onApproval?: (account: string, note: ApprovalNote) => void;
  presenter: RequestPresenter;
  tokens: TokenGateway;
}

const rateWindowSeconds = 60;
const maxRequestsPerWindow = 10;
const maxQueuedPerSession = 5;
const defaultPreSheetTimeoutMs = 30_000;
const maxSeenIds = 1_000;
const maxMessageChars = 100_000;
// The core refuses larger typed data; saying so here spares it the bytes.
const maxTypedDataBytes = 65_536;
/** The grant as the done island words it, or null when the token is not one Vigil can name. */
function approvedAmount(note: ApprovalNote): string | null {
  if (note.symbol === null || note.decimals === null) return null;
  const symbol = sanitizeDappText(note.symbol, 12);
  return note.limited
    ? approvedCopy.upTo(formatTokenDetail(note.amount, note.decimals), symbol)
    : approvedCopy.noLimit(symbol);
}

const maxSymbolChars = 32;
const maxTokenNameChars = 40;

const noop = (): void => undefined;
const failure = (code: number, message: string): RpcResponse => ({ error: { code, message } });
const rejected = failure(rpcCodes.userRejected, 'User rejected the request');
/** What a dapp is told when a lock ended its request: the same neutral answer as a refusal. */
export const lockDecline: RpcResponse = rejected;
const invalidParams = failure(rpcCodes.invalidParams, 'Invalid params');
/** Longer data is not echoed back to the screen, only refused. */
const maxSignedPayload = 4096;

const unsupported = failure(rpcCodes.unsupportedMethod, 'Method not supported');
const chainMismatch = failure(
  rpcCodes.invalidParams,
  'Transaction chain does not match the request',
);
const accountNotConnected = failure(rpcCodes.unauthorizedAccount, 'Account not connected');
const chainNotApproved = failure(rpcCodes.unsupportedChain, 'Chain not approved');
const expired = failure(rpcCodes.expired, 'Request expired');
const timedOut = failure(rpcCodes.expired, 'Request timed out');

interface SessionState {
  seen: Set<number>;
  window: number[];
  blockedUntil: number;
  queued: number;
  expiryToasted: boolean;
}

/** Dapps write the chain as a hex quantity, a number or a decimal string; absent means the request's own. */
function transactionChainMatches(encoded: unknown, requestChain: number): boolean {
  if (encoded === undefined || encoded === null) return true;
  if (typeof encoded === 'number') return encoded === requestChain;
  if (typeof encoded !== 'string') return false;
  if (/^[1-9][0-9]{0,15}$/.test(encoded)) return Number(encoded) === requestChain;
  return parseHexChainId(encoded) === requestChain;
}

/** The data of an `eth_sign` call, when it is plain hex, for the refusal sheet to show shortened. */
function signedPayload(request: SessionRequest): { signed?: string } {
  if (request.method !== 'eth_sign' || !Array.isArray(request.params)) return {};
  const data: unknown = request.params[1];
  return typeof data === 'string' && data.length <= maxSignedPayload && /^0x[0-9a-f]+$/iu.test(data)
    ? { signed: data }
    : {};
}

function chainOf(request: SessionRequest): { chainId?: number } {
  const chainId = parseEip155Chain(request.chainId);
  return chainId === null ? {} : { chainId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function singleObject(params: unknown): Record<string, unknown> | null {
  if (Array.isArray(params)) {
    return params.length === 1 && isRecord(params[0]) ? params[0] : null;
  }
  return isRecord(params) ? params : null;
}

/** A request that is still reading the chain and has not reached the signing sheet. */
export interface WaitingRead {
  topic: string;
  id: number;
  domain: string;
  /** The network the request is on, so the wait can name who is slow. */
  chainId?: number;
  startedAtMs: number;
}

const maxHandedOver = 20;

interface OpenRequest {
  domain: string;
  request: SessionRequest;
}

/**
 * Takes requests from every session and runs them one prompt at a time. It decides what each
 * method means and what the dapp is told; the signing interface decides everything about
 * what is signed.
 */
export class RequestCoordinator {
  private readonly states = new Map<string, SessionState>();
  private readonly queue: {
    request: SessionRequest;
    domain: string;
    /** A signing request still waiting for its answer, as opposed to a sheet that only informs. */
    declinable: boolean;
    run: () => Promise<void>;
  }[] = [];
  /** Requests being worked on, by session, with the site each came from. */
  private readonly open = new Map<string, Map<AbortController, OpenRequest>>();
  /** Requests answered by `close`, so a path that settles later does not answer them again. */
  private readonly declinedOnClose = new WeakSet<SessionRequest>();
  /** Requests whose dapp already has its answer, so a lock no longer leaves them unanswered. */
  private readonly answered = new WeakSet<AbortSignal>();
  private readonly sending = new Set<Promise<void>>();
  /** Every request handed to `handle`, so the manager can tell what never reached it. */
  private readonly received = new Set<string>();
  private running = false;
  private closed = false;
  /** Requests in the phase before the sheet, with how to end each one early. */
  private readonly reading = new Map<
    string,
    { info: WaitingRead; end: (why: 'declined') => void; retry: () => void }
  >();
  private readonly handOvers = new WeakMap<AbortSignal, () => void>();
  // The latest requests that reached the signing sheet, so the waiting sheet can tell a real hand-over from a failed read.
  private readonly handedOverKeys: string[] = [];
  private readonly retries = new WeakMap<AbortSignal, ReadRetry>();
  /** When each open request stops being waited for, in the clock of `nowMs`. */
  private readonly deadlines = new WeakMap<AbortSignal, number>();
  private readonly waitingListeners = new Set<() => void>();

  constructor(private readonly deps: CoordinatorDeps) {}

  /**
   * Stops accepting requests, drops the queue and withdraws what is open, so nothing still
   * waiting on the network can put a card in front of the next session. Every request that has
   * no answer yet, queued or open, is declined to its dapp, or the relay would hand it back
   * after the next unlock; the declines are started here and `drain` waits for them to leave.
   * The sites whose signing requests were still waiting are returned, one entry per request,
   * so the user can be told.
   */
  close(): string[] {
    this.closed = true;
    const waiting: string[] = [];
    for (const item of this.queue) {
      if (!item.declinable) continue;
      waiting.push(item.domain);
      void this.reply(item.request, rejected);
    }
    for (const requests of this.open.values()) {
      for (const [controller, { domain, request }] of requests) {
        if (!this.answered.has(controller.signal)) {
          waiting.push(domain);
          void this.reply(request, rejected);
          this.declinedOnClose.add(request);
        }
        controller.abort('locked');
      }
    }
    this.queue.length = 0;
    return waiting;
  }

  /** Resolves once every answer sent so far has left, so the client can be shut down after it. */
  async drain(): Promise<void> {
    await Promise.allSettled([...this.sending]);
  }

  /** Withdraws every request of a session that is gone: a prompt still on screen must not sign. */
  sessionEnded(topic: string): void {
    this.withdraw(topic, 'ended');
  }

  private withdraw(topic: string, reason: 'flagged' | 'ended'): void {
    for (const controller of this.open.get(topic)?.keys() ?? []) controller.abort(reason);
  }

  private isWithdrawn(signal: AbortSignal): boolean {
    return signal.aborted;
  }

  private withdrawnOrRejected(signal: AbortSignal): RpcResponse {
    return signal.aborted ? this.withdrawnReply(signal) : rejected;
  }

  /** Only a flagged site is told why; a session that ended or a lock gets a neutral answer. */
  private withdrawnReply(signal: AbortSignal): RpcResponse {
    return signal.reason === 'flagged'
      ? failure(rpcCodes.unauthorizedAccount, 'Site flagged')
      : rejected;
  }

  /** Whether the request was ever handed to this coordinator, answered or not. */
  hasReceived(topic: string, id: number): boolean {
    return this.received.has(`${topic}:${String(id)}`);
  }

  handle(request: SessionRequest): void {
    if (this.closed) return;
    this.received.add(`${request.topic}:${String(request.id)}`);
    if (this.received.size > maxSeenIds) {
      const oldest = this.received.values().next().value;
      if (oldest !== undefined) this.received.delete(oldest);
    }
    const session = this.deps.sessions.get(request.topic);
    if (session === undefined) {
      void this.reply(request, failure(rpcCodes.unauthorizedAccount, 'Session not found'));
      return;
    }
    if (this.flagged(request, session)) {
      void this.reply(request, failure(rpcCodes.unauthorizedAccount, 'Site flagged'));
      void this.deps.endSession(request.topic).catch(() => undefined);
      this.dropQueued(request.topic);
      this.withdraw(request.topic, 'flagged');
      this.enqueue(request, session.domain, false, () =>
        this.deps.presenter.showRefusal({
          code: 'site_flagged',
          method: request.method,
          domain: session.domain,
          account: session.account,
        }),
      );
      return;
    }
    const state = this.stateOf(request.topic);
    if (state.seen.has(request.id)) return;
    state.seen.add(request.id);
    if (state.seen.size > maxSeenIds) {
      const oldest = state.seen.values().next().value;
      if (oldest !== undefined) state.seen.delete(oldest);
    }

    const now = this.deps.nowSeconds();
    if (state.blockedUntil > now) {
      void this.reply(request, failure(rpcCodes.rateLimited, 'Too many requests'));
      return;
    }
    state.window = state.window.filter((at) => now - at < rateWindowSeconds);
    if (state.window.length >= maxRequestsPerWindow || state.queued >= maxQueuedPerSession) {
      state.blockedUntil = now + rateWindowSeconds;
      // A full queue is told apart from a busy minute so the app knows to wait, not to resend.
      const message =
        state.queued >= maxQueuedPerSession ? 'Too many requests waiting' : 'Too many requests';
      void this.reply(request, failure(rpcCodes.rateLimited, message));
      this.deps.presenter.toast('request_rate_limited', session.domain);
      return;
    }
    state.window.push(now);

    if (this.isExpired(request)) {
      this.expire(request, session, state);
      return;
    }
    const route = routeMethod(request.method);
    if (route.kind === 'refuse') {
      void this.reply(request, unsupported);
      this.enqueue(request, session.domain, false, () =>
        this.deps.presenter.showRefusal({
          code: route.code,
          method: request.method,
          domain: session.domain,
          account: session.account,
          ...signedPayload(request),
        }),
      );
      return;
    }
    this.enqueue(request, session.domain, true, async () => {
      if (this.isExpired(request)) {
        this.expire(request, session, state);
        return;
      }
      // What was true on arrival may not be true by the time the request reaches the front.
      const current = this.deps.sessions.get(request.topic);
      if (current === undefined || this.flagged(request, current)) {
        await this.reply(request, failure(rpcCodes.unauthorizedAccount, 'Site flagged'));
        return;
      }
      // The wallet must still be listed, able to sign and holding the session's address. If not, the
      // session ends here and the app is told it is gone, without a sheet.
      const signer = await this.deps.signerFor(current);
      if (signer === 'unavailable') {
        // The list could not be read, which does not mean the wallet is gone: this request fails closed and
        // the session stays for the next one.
        await this.reply(request, rejected);
        return;
      }
      if (signer === null) {
        await this.reply(request, failure(rpcCodes.unauthorizedAccount, 'Session not found'));
        void this.deps.endSession(request.topic).catch(() => undefined);
        this.dropQueued(request.topic);
        this.withdraw(request.topic, 'ended');
        return;
      }
      const bound: SessionView = { ...session, walletId: signer };
      const controller = new AbortController();
      const open = this.open.get(request.topic) ?? new Map<AbortController, OpenRequest>();
      open.set(controller, { domain: session.domain, request });
      this.open.set(request.topic, open);
      const gate = this.watchRead(request, session.domain, controller);
      try {
        await Promise.race([
          this.dispatch(route.kind, request, bound, controller.signal),
          gate.ended,
        ]);
      } catch {
        if (controller.signal.aborted) {
          await this.reply(request, this.withdrawnReply(controller.signal));
          return;
        }
        // Anything unexpected answers as a rejection: nothing was signed and the dapp learns nothing more.
        await this.reply(request, rejected);
        if (this.isWithdrawn(controller.signal)) return;
        await this.deps.presenter
          .showRefusal({
            code: 'request_failed',
            method: request.method,
            domain: session.domain,
            account: session.account,
          })
          .catch(() => undefined);
      } finally {
        gate.stop();
        open.delete(controller);
        this.answered.delete(controller.signal);
        if (open.size === 0) this.open.delete(request.topic);
      }
    });
  }

  /** The requests that are still reading the chain, oldest first. */
  waiting(): readonly WaitingRead[] {
    return [...this.reading.values()].map((entry) => entry.info);
  }

  /** Keys (`topic:id`) of the latest requests whose read finished and whose sheet opened. */
  handedOver(): readonly string[] {
    return [...this.handedOverKeys];
  }

  onWaitingChange(listener: () => void): () => void {
    this.waitingListeners.add(listener);
    return () => this.waitingListeners.delete(listener);
  }

  /** The user's choice to run the chain read again. Nothing is signed or sent twice by it. */
  retry(topic: string, id: number): void {
    this.reading.get(`${topic}:${String(id)}`)?.retry();
  }

  /** The user's own choice to stop waiting: the app is told it was rejected and the queue moves on. */
  decline(topic: string, id: number): void {
    this.reading.get(`${topic}:${String(id)}`)?.end('declined');
  }

  private notifyWaiting(): void {
    [...this.waitingListeners].forEach((listener) => {
      listener();
    });
  }

  /**
   * Bounds the phase before the signing sheet. Once the sheet or a card that asks the user is
   * up, the clock stops for good: a person may take as long as they need, and a timer that fired
   * then would drop a signature instead of answering the app. Past the bound the request is
   * aborted, so a late read cannot ask for a signature, and the app gets one clear refusal.
   */
  private watchRead(
    request: SessionRequest,
    domain: string,
    controller: AbortController,
  ): { ended: Promise<void>; stop: () => void } {
    const key = `${request.topic}:${String(request.id)}`;
    let finish: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (this.reading.delete(key)) this.notifyWaiting();
    };
    const end = (why: 'timeout' | 'declined') => {
      if (controller.signal.aborted) return;
      stop();
      controller.abort(why);
      void this.reply(request, why === 'timeout' ? timedOut : rejected);
      this.declinedOnClose.add(request);
      if (why === 'timeout') this.deps.presenter.toast('request_timed_out', domain);
      finish();
    };
    const retryListeners = new Set<() => void>();
    this.retries.set(controller.signal, {
      subscribe: (listener) => {
        retryListeners.add(listener);
        return () => retryListeners.delete(listener);
      },
    });
    this.reading.set(key, {
      retry: () => {
        [...retryListeners].forEach((listener) => {
          listener();
        });
      },
      info: {
        topic: request.topic,
        id: request.id,
        domain,
        ...chainOf(request),
        startedAtMs: (this.deps.nowMs ?? Date.now)(),
      },
      end,
    });
    const waitMs = this.deps.preSheetTimeoutMs ?? defaultPreSheetTimeoutMs;
    const expiresInMs =
      request.expiryTimestamp === undefined
        ? Infinity
        : (request.expiryTimestamp - this.deps.nowSeconds()) * 1000;
    this.deadlines.set(
      controller.signal,
      (this.deps.nowMs ?? Date.now)() + Math.min(waitMs, expiresInMs),
    );
    timer = setTimeout(() => {
      end('timeout');
    }, waitMs);
    this.handOvers.set(controller.signal, () => {
      this.handedOverKeys.push(key);
      if (this.handedOverKeys.length > maxHandedOver) this.handedOverKeys.shift();
      stop();
    });
    this.notifyWaiting();
    return { ended, stop };
  }

  /** Connect-time checks do not carry over: the lists and Verify are asked again every time. */
  private flagged(request: SessionRequest, session: SessionView): boolean {
    if (request.verify?.isScam === true || request.verify?.validation === 'INVALID') return true;
    const hosts = [session.domain, session.verifiedHost, session.claimedHost];
    return hosts.some((host) => host !== null && this.deps.phishing().check(host) === 'blocked');
  }

  private stateOf(topic: string): SessionState {
    const existing = this.states.get(topic);
    if (existing !== undefined) return existing;
    const created: SessionState = {
      seen: new Set(),
      window: [],
      blockedUntil: 0,
      queued: 0,
      expiryToasted: false,
    };
    this.states.set(topic, created);
    return created;
  }

  private isExpired(request: SessionRequest): boolean {
    const expiry = request.expiryTimestamp;
    // The dapp supplies it. One that is not a number cannot be held to, so it counts as passed.
    return expiry !== undefined && !(Number.isFinite(expiry) && expiry > this.deps.nowSeconds());
  }

  private expire(request: SessionRequest, session: SessionView, state: SessionState): void {
    void this.reply(request, expired);
    if (!state.expiryToasted) {
      state.expiryToasted = true;
      this.deps.presenter.toast('request_expired', session.domain);
    }
  }

  private enqueue(
    request: SessionRequest,
    domain: string,
    declinable: boolean,
    run: () => Promise<void>,
  ): void {
    this.stateOf(request.topic).queued += 1;
    this.queue.push({ request, domain, declinable, run });
    void this.pump();
  }

  /** Rejects everything from a site that was just flagged and has not been shown yet. */
  private dropQueued(topic: string): void {
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const item = this.queue[index];
      if (item?.request.topic !== topic) continue;
      this.queue.splice(index, 1);
      this.stateOf(topic).queued -= 1;
      void this.reply(item.request, failure(rpcCodes.unauthorizedAccount, 'Site flagged'));
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
        this.stateOf(next.request.topic).queued -= 1;
        await next.run().catch(() => undefined);
      }
    } finally {
      this.running = false;
    }
  }

  private reply(request: SessionRequest, response: RpcResponse): Promise<void> {
    if (this.declinedOnClose.has(request)) return Promise.resolve();
    const sent = this.deps.respond(request.topic, request.id, response).catch(() => undefined);
    this.sending.add(sent);
    void sent.then(() => this.sending.delete(sent));
    return sent;
  }

  private async refuse(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
    response: RpcResponse,
    info?: { code: RefusalCode; chainId?: number },
  ): Promise<void> {
    await this.reply(request, response);
    // A lock or a flagged site during the reply must not leave a card for the next session.
    if (info === undefined || signal.aborted) return;
    await this.deps.presenter.showRefusal({
      code: info.code,
      method: request.method,
      domain: session.domain,
      account: session.account,
      ...(info.chainId === undefined ? {} : { chainId: info.chainId }),
    });
  }

  private async dispatch(
    kind:
      | 'send_transaction'
      | 'personal_sign'
      | 'sign_typed_data'
      | 'switch_chain'
      | 'add_chain'
      | 'watch_asset',
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    switch (kind) {
      case 'send_transaction':
        return this.sendTransaction(request, session, signal);
      case 'personal_sign':
        return this.personalSign(request, session, signal);
      case 'sign_typed_data':
        return this.signTypedData(request, session, signal);
      case 'switch_chain':
      case 'add_chain':
        return this.switchChain(request, session, signal);
      case 'watch_asset':
        return this.watchAsset(request, session, signal);
    }
  }

  /** The chain a request addresses, when the session holds it and it is still switched on. */
  private requestChain(request: SessionRequest, session: SessionView): number | null {
    const chainId = parseEip155Chain(request.chainId);
    if (chainId === null || !session.chains.includes(chainId)) return null;
    return chainStatus(chainId, this.deps.network()) === 'available' ? chainId : null;
  }

  /** A refusal with a reason is explained here; one without was already explained by the sheet. */
  private async answer(
    request: SessionRequest,
    session: SessionView,
    outcome: SigningOutcome,
    signal: AbortSignal,
  ): Promise<void> {
    this.answered.add(signal);
    if (signal.aborted) return this.reply(request, this.withdrawnReply(signal));
    await this.reply(request, outcome.status === 'signed' ? { result: outcome.result } : rejected);
    if (outcome.status !== 'refused' || outcome.reason === undefined || this.isWithdrawn(signal))
      return;
    await this.deps.presenter.showRefusal({
      code: outcome.reason,
      method: request.method,
      domain: session.domain,
      account: session.account,
    });
  }

  private async sendTransaction(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    const transaction = singleObject(request.params);
    if (
      transaction === null ||
      typeof transaction['from'] !== 'string' ||
      !isAddress(transaction['from'], { strict: false })
    ) {
      return this.reply(request, invalidParams);
    }
    if (!isAddressEqual(transaction['from'], session.account as `0x${string}`)) {
      return this.refuse(request, session, signal, accountNotConnected, {
        code: 'account_not_connected',
      });
    }
    const chainId = this.requestChain(request, session);
    if (chainId === null) return this.reply(request, chainNotApproved);
    // A chain inside the transaction that differs from the request's is a replay attempt; an
    // unreadable one is treated the same way.
    if (!transactionChainMatches(transaction['chainId'], chainId)) {
      return this.refuse(request, session, signal, chainMismatch, {
        code: 'chain_mismatch',
        chainId,
      });
    }
    const to = transaction['to'];
    if (to === undefined || to === null || to === '') {
      return this.refuse(
        request,
        session,
        signal,
        failure(rpcCodes.unsupportedMethod, 'Contract creation is not supported'),
        {
          code: 'contract_creation_refused',
        },
      );
    }
    const retry = this.retries.get(signal);
    const answerByMs = this.deadlines.get(signal);
    const outcome = await this.deps.signing.sendTransaction({
      requester: { kind: 'dapp', domain: session.domain, verified: session.verified },
      account: session.account,
      ...(session.walletId === null ? {} : { walletId: session.walletId }),
      chainId,
      transaction,
      signal,
      onSheet: this.handOvers.get(signal) ?? noop,
      ...(retry === undefined ? {} : { retry }),
      ...(answerByMs === undefined ? {} : { answerByMs }),
      onApproval: (note: ApprovalNote) => {
        this.deps.onApproval?.(session.account, note);
        if (note.outcome === 'granted') {
          this.deps.presenter.approved?.({
            domain: session.domain,
            amount: approvedAmount(note),
          });
        }
      },
    });
    return this.answer(request, session, outcome, signal);
  }

  private async personalSign(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    const params = request.params;
    if (!Array.isArray(params) || params.length < 2) return this.reply(request, invalidParams);
    const [message, address] = params as unknown[];
    if (
      typeof message !== 'string' ||
      message.length > maxMessageChars ||
      typeof address !== 'string' ||
      !isAddress(address, { strict: false })
    ) {
      return this.reply(request, invalidParams);
    }
    if (!isAddressEqual(address, session.account as `0x${string}`)) {
      return this.refuse(request, session, signal, accountNotConnected, {
        code: 'account_not_connected',
      });
    }
    const chainId = this.requestChain(request, session);
    if (chainId === null) return this.reply(request, chainNotApproved);
    const messageHex = /^0x(?:[0-9a-fA-F]{2})*$/.test(message)
      ? message.slice(2).toLowerCase()
      : stringToHex(message).slice(2);
    const outcome = await this.deps.signing.signPersonalMessage({
      requester: { kind: 'dapp', domain: session.domain, verified: session.verified },
      account: session.account,
      ...(session.walletId === null ? {} : { walletId: session.walletId }),
      chainId,
      messageHex,
      signal,
      onSheet: this.handOvers.get(signal) ?? noop,
    });
    return this.answer(request, session, outcome, signal);
  }

  private async signTypedData(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    const params = request.params;
    if (!Array.isArray(params) || params.length !== 2) return this.reply(request, invalidParams);
    const [address, data] = params as unknown[];
    const json = typeof data === 'string' ? data : isRecord(data) ? JSON.stringify(data) : null;
    if (
      typeof address !== 'string' ||
      !isAddress(address, { strict: false }) ||
      json === null ||
      new TextEncoder().encode(json).length > maxTypedDataBytes
    ) {
      return this.reply(request, invalidParams);
    }
    if (!isAddressEqual(address, session.account as `0x${string}`)) {
      return this.refuse(request, session, signal, accountNotConnected, {
        code: 'account_not_connected',
      });
    }
    const chainId = this.requestChain(request, session);
    if (chainId === null) return this.reply(request, chainNotApproved);
    const outcome = await this.deps.signing.signTypedData({
      requester: { kind: 'dapp', domain: session.domain, verified: session.verified },
      account: session.account,
      ...(session.walletId === null ? {} : { walletId: session.walletId }),
      chainId,
      json,
      signal,
      onSheet: this.handOvers.get(signal) ?? noop,
    });
    return this.answer(request, session, outcome, signal);
  }

  private async switchChain(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    const requested = singleObject(request.params);
    const chainId = requested === null ? null : parseHexChainId(requested['chainId']);
    if (chainId === null) return this.reply(request, invalidParams);
    const status: ChainStatus = chainStatus(chainId, this.deps.network());
    if (status !== 'available') {
      return this.refuse(
        request,
        session,
        signal,
        failure(rpcCodes.unrecognizedChain, 'Unrecognized chain'),
        {
          code: status === 'other_mode' ? 'mainnet_off' : 'chain_unsupported',
          chainId,
        },
      );
    }
    // The chains were chosen when the user connected. A dapp cannot widen that by asking here.
    if (!session.chains.includes(chainId)) {
      return this.refuse(request, session, signal, chainNotApproved, {
        code: 'chain_not_in_session',
        chainId,
      });
    }
    await this.deps.sessions.switchChain(request.topic, chainId);
    if (signal.aborted) return this.reply(request, this.withdrawnReply(signal));
    this.deps.presenter.toast('network_switched', session.domain, chainName(chainId));
    await this.reply(request, { result: null });
  }

  private async watchAsset(
    request: SessionRequest,
    session: SessionView,
    signal: AbortSignal,
  ): Promise<void> {
    const params = singleObject(request.params);
    if (params === null) return this.reply(request, invalidParams);
    if (params['type'] !== 'ERC20') return this.reply(request, unsupported);
    const options = params['options'];
    if (!isRecord(options)) return this.reply(request, invalidParams);
    const { address, symbol, decimals } = options;
    if (
      typeof address !== 'string' ||
      !isAddress(address, { strict: false }) ||
      typeof symbol !== 'string' ||
      symbol.length === 0 ||
      symbol.length > maxSymbolChars ||
      typeof decimals !== 'number' ||
      !Number.isInteger(decimals)
    ) {
      return this.reply(request, invalidParams);
    }
    const chainId = this.requestChain(request, session);
    if (chainId === null) return this.reply(request, chainNotApproved);

    const token = getAddress(address);
    // The image field is never read: fetching a dapp-chosen URL would tell it when the user looked.
    const onChain = await this.deps.tokens.onChainInfo(chainId, token);
    if (onChain === null) return this.reply(request, invalidParams);
    const listed = await this.deps.tokens.listedToken(chainId, token);

    const tokenName = sanitizeDappText(onChain.name ?? '', maxTokenNameChars);
    const base = {
      domain: session.domain,
      chainId,
      address: token,
      decimals: onChain.decimals,
      ...(tokenName === '' || tokenName === onChain.symbol ? {} : { name: tokenName }),
    };
    let prompt: WatchAssetPrompt;
    if (listed === null) {
      prompt = { kind: 'unlisted', ...base, symbol: onChain.symbol };
    } else if (listed.symbol.toLowerCase() === symbol.toLowerCase()) {
      prompt = { kind: 'listed', ...base, symbol: listed.symbol };
    } else {
      prompt = { kind: 'symbol_mismatch', ...base, symbol: listed.symbol, claimedSymbol: symbol };
    }
    // A lock or a flagged site while the token was being read must not open the card afterwards.
    if (signal.aborted) return this.reply(request, this.withdrawnReply(signal));
    const decision = await this.deps.presenter.confirmWatchAsset(prompt);
    if (decision === 'cancel' || this.isWithdrawn(signal)) {
      return this.reply(request, this.withdrawnOrRejected(signal));
    }
    await this.deps.tokens.add(chainId, token, prompt.kind === 'unlisted');
    await this.reply(request, { result: true });
  }
}

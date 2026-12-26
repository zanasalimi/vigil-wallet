import { ProjectIdMissingError, SessionGoneError } from './errors';
import './polyfills';

import { Core } from '@walletconnect/core';
import type { ICore, SessionTypes } from '@walletconnect/types';
import { WalletKit } from '@reown/walletkit';

import { parseEip155Chain } from './chains';
import type { ActiveSession, ProposalEvent, WalletKitPort } from './manager';
import { readProjectId } from './projectId';
import type { PersonaStorage } from './personaStorage';
import type { RpcResponse, SessionRequest } from './requests';

export interface WalletKitFactoryDeps {
  /** The project id from the Expo config. Never logged or put in an error. */
  projectId: string | null;
  metadata: { name: string; description: string; url: string; icons: string[] };
}

/**
 * The core keeps one shared instance per process unless this flag is set, and a second core
 * would then silently reuse the first one's storage: the previous persona's. Without a place
 * to set the flag, the client is not started at all.
 */
export function isolateCore(): void {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  if (env === undefined) throw new Error('core_isolation_unavailable');
  env['DISABLE_GLOBAL_CORE'] = 'true';
}

// The client answers an unknown session with this text and no error code.
const sessionGone = /No matching key.*session topic doesn't exist/i;

function isSessionGone(error: unknown): boolean {
  return error instanceof Error && sessionGone.test(error.message);
}

const userRejected = { code: 5000, message: 'User rejected.' };
const userDisconnected = { code: 6000, message: 'User disconnected.' };

function eip155(session: SessionTypes.Struct): { chains: number[]; account: string } | null {
  const accounts = session.namespaces['eip155']?.accounts ?? [];
  const chains: number[] = [];
  let account: string | null = null;
  for (const entry of accounts) {
    const [namespace, reference, address] = entry.split(':');
    const chain = parseEip155Chain(`${namespace ?? ''}:${reference ?? ''}`);
    if (chain === null || address === undefined) continue;
    account ??= address;
    if (!chains.includes(chain)) chains.push(chain);
  }
  return account === null ? null : { chains, account };
}

// Every relayer entry point that can open the socket, directly or to send or receive something.
// The relayer calls them on itself, so replacing them on the instance closes each path: the
// network listener it registers with no way to remove it, the reconnect timers, and a late
// publish, which would otherwise reconnect and clear the "explicitly closed" flag.
const socketOpeners = [
  'transportOpen',
  'restartTransport',
  'connect',
  'toEstablishConnection',
  'request',
  'publish',
  'subscribe',
  'createProvider',
] as const;

function sealRelayer(relayer: ICore['relayer']): void {
  const refuse = (): Promise<never> => Promise.reject(new Error('core_shut_down'));
  for (const name of socketOpeners) Reflect.set(relayer, name, refuse);
  // A relayer that never connected has no provider to detach from.
  const provider: unknown = Reflect.get(relayer, 'provider');
  const unregister: unknown = Reflect.get(relayer, 'unregisterProviderListeners');
  if (
    typeof unregister === 'function' &&
    typeof Reflect.get(Object(provider), 'off') === 'function'
  )
    unregister.call(relayer);
}

// How long a connection attempt that was under way at shutdown gets to finish so it can be closed.
const pendingConnectBoundMs = 2_000;

async function within(work: Promise<unknown>): Promise<void> {
  let cancel: () => void = () => undefined;
  const bound = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, pendingConnectBoundMs);
    cancel = () => {
      clearTimeout(timer);
    };
  });
  try {
    await Promise.race([work.catch(() => undefined), bound]);
  } finally {
    cancel();
  }
}

// A connection attempt checks "explicitly closed" only at the start of each try, and a socket that
// is still opening is skipped by the close. So the attempt is awaited, and whatever is open after
// it is closed.
async function closeConnectionInFlight(relayer: ICore['relayer']): Promise<void> {
  const pending: unknown = Reflect.get(relayer, 'connectPromise');
  if (pending instanceof Promise) await within(pending);
  if (relayer.connected || relayer.connecting)
    await within(Promise.resolve().then(() => relayer.provider.disconnect()));
}

function forgetCoreState(core: Pick<ICore, 'relayer' | 'crypto'>): void {
  core.crypto.keychain.keychain.clear();
  const { subscriber } = core.relayer;
  subscriber.subscriptions.clear();
  subscriber.pending.clear();
  const topics: unknown = Reflect.get(subscriber.topicMap, 'map');
  if (topics instanceof Map) topics.clear();
  Reflect.set(subscriber, 'cached', []);
}

/**
 * Stops everything the core keeps running, for good. Closing the socket alone is not enough: the
 * heartbeat goes on pulsing, and the relayer reopens the connection when the network comes back,
 * so a locked wallet would keep a second connection from this device and the old persona in
 * memory. Nothing on this core can open the relay again once this has run.
 */
export async function shutDownCore(
  core: Pick<ICore, 'relayer' | 'heartbeat' | 'crypto'>,
  stopNetworkListeners: () => void = () => undefined,
): Promise<void> {
  sealRelayer(core.relayer);
  try {
    await core.relayer.transportClose();
    await closeConnectionInFlight(core.relayer);
  } finally {
    core.heartbeat.stop();
    core.relayer.events.removeAllListeners();
    stopNetworkListeners();
    forgetCoreState(core);
  }
}

// The sign client builds its own logger, at error level, and no option reaches it: its stores
// and engine would still write to the console, some of them with request details. A logger set
// to "silent" also silences the children made from it afterwards, so the root and the loggers
// the client has already handed to its stores are enough.
function silenceLoggers(root: unknown, depth = 3, seen = new Set<unknown>()): void {
  if (typeof root !== 'object' || root === null || seen.has(root) || depth < 0) return;
  seen.add(root);
  const logger: unknown = Reflect.get(root, 'logger');
  if (
    typeof logger === 'object' &&
    logger !== null &&
    typeof Reflect.get(logger, 'level') === 'string'
  ) {
    Reflect.set(logger, 'level', 'silent');
  }
  for (const key of Object.keys(root)) {
    if (key !== 'core' && key !== 'logger') silenceLoggers(Reflect.get(root, key), depth - 1, seen);
  }
}

/** Calls `handler` every time the relay connects, which is the moment a decline can get through. */
export function onRelayConnected(core: Pick<ICore, 'relayer'>, handler: () => void): () => void {
  core.relayer.events.on('relayer_connect', handler);
  return () => {
    core.relayer.events.off('relayer_connect', handler);
  };
}

interface NetInfoGlobal {
  addEventListener: (listener: (state: unknown) => void) => () => void;
}

/**
 * The relayer subscribes to the network through a global and throws the unsubscribe function
 * away, which would keep the whole old core reachable. The subscriptions made while `work` runs
 * are collected so shutdown can end them. The app has no other network listener of its own.
 */
export async function trackNetworkListeners<T>(
  work: () => Promise<T>,
): Promise<{ value: T; stop: () => void }> {
  const unsubscribes: (() => void)[] = [];
  const holder = (globalThis as { NetInfo?: NetInfoGlobal }).NetInfo;
  const original = holder?.addEventListener;
  if (holder !== undefined && original !== undefined) {
    holder.addEventListener = (listener) => {
      const off = original.call(holder, listener);
      unsubscribes.push(off);
      return off;
    };
  }
  try {
    const value = await work();
    return {
      value,
      stop: () => {
        unsubscribes.splice(0).forEach((off) => {
          off();
        });
      },
    };
  } finally {
    if (holder !== undefined && original !== undefined) holder.addEventListener = original;
  }
}

/**
 * Builds the WalletConnect client on the persona's own storage. `storage` is always passed
 * to the core, so the client's default storage is never constructed.
 */
export async function createWalletKitPort(
  storage: PersonaStorage,
  deps: WalletKitFactoryDeps,
): Promise<WalletKitPort> {
  const projectId = readProjectId({ walletConnectProjectId: deps.projectId });
  if (projectId === null) throw new ProjectIdMissingError();
  isolateCore();
  // The client types its storage as an abstract class; PersonaStorage matches its shape.
  const core = new Core({
    projectId,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    storage,
    // The SDK reports usage to a third-party service unless told not to.
    telemetryEnabled: false,
    // The SDK writes its own errors to the console, such as a lost connection, and its messages
    // can carry request details. Nothing it logs is wanted in any build.
    logger: 'silent',
  });
  // Core declares an optional property without `| undefined`, which strict optional typing rejects.
  const network = await trackNetworkListeners(() =>
    WalletKit.init({ core: core as ICore, metadata: deps.metadata }),
  );
  const kit = network.value;
  silenceLoggers(kit.engine.signClient);

  const toSession = (session: SessionTypes.Struct): ActiveSession | null => {
    const parsed = eip155(session);
    if (parsed === null) return null;
    return {
      topic: session.topic,
      expiry: session.expiry,
      chains: parsed.chains,
      account: parsed.account,
      peerUrl: session.peer.metadata.url,
      peerName: session.peer.metadata.name,
    };
  };

  // Set first on destroy. A reply that finishes after the lock must not reach the relay, or it
  // would reconnect for the old persona.
  let destroyed = false;
  const unlessDestroyed =
    <Args extends unknown[]>(run: (...args: Args) => Promise<void>) =>
    (...args: Args): Promise<void> =>
      destroyed ? Promise.resolve() : run(...args);

  const port: WalletKitPort = {
    on(event: 'proposal' | 'request' | 'ended', handler: never): () => void {
      if (event === 'proposal') {
        const listener = (
          args: Parameters<Parameters<typeof kit.on<'session_proposal'>>[1]>[0],
        ) => {
          const { proposer, requiredNamespaces, optionalNamespaces } = args.params;
          const proposal: ProposalEvent = {
            id: args.id,
            proposal: {
              proposer: { name: proposer.metadata.name, url: proposer.metadata.url },
              verify: {
                validation: args.verifyContext.verified.validation,
                origin: args.verifyContext.verified.origin,
                isScam: args.verifyContext.verified.isScam === true,
              },
              requiredNamespaces,
              optionalNamespaces,
            },
          };
          (handler as (payload: ProposalEvent) => void)(proposal);
        };
        kit.on('session_proposal', listener);
        return () => void kit.off('session_proposal', listener);
      }
      if (event === 'request') {
        const listener = (args: Parameters<Parameters<typeof kit.on<'session_request'>>[1]>[0]) => {
          const { request, chainId } = args.params;
          const payload: SessionRequest = {
            topic: args.topic,
            id: args.id,
            chainId,
            method: request.method,
            params: request.params as unknown,
            verify: {
              validation: args.verifyContext.verified.validation,
              isScam: args.verifyContext.verified.isScam === true,
            },
            ...(request.expiryTimestamp === undefined
              ? {}
              : { expiryTimestamp: request.expiryTimestamp }),
          };
          (handler as (payload: SessionRequest) => void)(payload);
        };
        kit.on('session_request', listener);
        return () => void kit.off('session_request', listener);
      }
      const ended = handler as (payload: { topic: string; reason: 'deleted' | 'expired' }) => void;
      const onDelete = ({ topic }: { topic: string }) => {
        ended({ topic, reason: 'deleted' });
      };
      const onExpire = ({ topic }: { topic: string }) => {
        ended({ topic, reason: 'expired' });
      };
      kit.on('session_delete', onDelete);
      kit.engine.signClient.events.on('session_expire', onExpire);
      return () => {
        kit.off('session_delete', onDelete);
        kit.engine.signClient.events.off('session_expire', onExpire);
      };
    },
    pair: unlessDestroyed((uri: string) => kit.pair({ uri })),
    approveSession: async ({ id, namespaces }) => {
      if (destroyed) throw new Error('core_shut_down');
      const session = await kit.approveSession({ id, namespaces });
      return { topic: session.topic, expiry: session.expiry };
    },
    rejectSession: unlessDestroyed((id: number) => kit.rejectSession({ id, reason: userRejected })),
    respond: unlessDestroyed(async (topic: string, id: number, response: RpcResponse) => {
      try {
        await kit.respondSessionRequest({
          topic,
          response:
            'result' in response
              ? { id, jsonrpc: '2.0', result: response.result }
              : { id, jsonrpc: '2.0', error: response.error },
        });
      } catch (error) {
        throw isSessionGone(error) ? new SessionGoneError() : error;
      }
    }),
    discardRequest: unlessDestroyed(async (topic: string, id: number) => {
      // Ids are chosen by each dapp, so only the pair names one request.
      const held = kit.getPendingSessionRequests();
      if (!held.some((request) => request.topic === topic && request.id === id)) return;
      // The client's own clean-up after an answer: it removes the request from its store and
      // expirer and lets the queue move to the next one. It is not in the typed surface, so the
      // store's public delete is the fallback, which frees the entry but not the queue.
      const engine: unknown = kit.engine;
      const cleanup: unknown = Reflect.get(Object(engine), 'cleanupAfterResponse');
      if (typeof cleanup === 'function') {
        cleanup.call(engine, { topic, response: { id, jsonrpc: '2.0', result: null } });
        return;
      }
      await kit.engine.signClient.pendingRequest.delete(id, userDisconnected);
    }),
    disconnect: unlessDestroyed((topic: string) =>
      kit.disconnectSession({ topic, reason: userDisconnected }),
    ),
    activeSessions: () =>
      Object.values(kit.getActiveSessions()).flatMap((session) => toSession(session) ?? []),
    onRelayConnected: (handler) => onRelayConnected(core, handler),
    pendingRequests: () => kit.getPendingSessionRequests().map(({ topic, id }) => ({ topic, id })),
    emitChainChanged: unlessDestroyed((topic: string, chainId: number) =>
      kit.emitSessionEvent({
        topic,
        event: { name: 'chainChanged', data: chainId },
        chainId: `eip155:${String(chainId)}`,
      }),
    ),
    destroy: () => {
      destroyed = true;
      return shutDownCore(core, network.stop);
    },
  };
  return port;
}

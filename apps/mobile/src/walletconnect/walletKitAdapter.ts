import { ProjectIdMissingError } from './errors';
import './polyfills';

import { Core } from '@walletconnect/core';
import type { ICore, SessionTypes } from '@walletconnect/types';
import { WalletKit } from '@reown/walletkit';

import { parseEip155Chain } from './chains';
import type { ActiveSession, ProposalEvent, WalletKitPort } from './manager';
import { readProjectId } from './projectId';
import type { PersonaStorage } from './personaStorage';
import type { SessionRequest } from './requests';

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
  });
  // Core declares an optional property without `| undefined`, which strict optional typing rejects.
  const kit = await WalletKit.init({ core: core as ICore, metadata: deps.metadata });

  const toSession = (session: SessionTypes.Struct): ActiveSession | null => {
    const parsed = eip155(session);
    if (parsed === null) return null;
    return {
      topic: session.topic,
      expiry: session.expiry,
      chains: parsed.chains,
      account: parsed.account,
      peerUrl: session.peer.metadata.url,
    };
  };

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
    pair: (uri) => kit.pair({ uri }),
    approveSession: async ({ id, namespaces }) => {
      const session = await kit.approveSession({ id, namespaces });
      return { topic: session.topic, expiry: session.expiry };
    },
    rejectSession: (id) => kit.rejectSession({ id, reason: userRejected }),
    respond: (topic, id, response) =>
      kit.respondSessionRequest({
        topic,
        response:
          'result' in response
            ? { id, jsonrpc: '2.0', result: response.result }
            : { id, jsonrpc: '2.0', error: response.error },
      }),
    disconnect: (topic) => kit.disconnectSession({ topic, reason: userDisconnected }),
    activeSessions: () =>
      Object.values(kit.getActiveSessions()).flatMap((session) => toSession(session) ?? []),
    updateSessionChains: async (topic, chains, account) => {
      const existing = kit.getActiveSessions()[topic]?.namespaces['eip155'];
      if (existing === undefined) return;
      const { acknowledged } = await kit.updateSession({
        topic,
        namespaces: {
          eip155: {
            ...existing,
            chains: chains.map((chain) => `eip155:${String(chain)}`),
            accounts: chains.map((chain) => `eip155:${String(chain)}:${account}`),
          },
        },
      });
      await acknowledged();
    },
    emitChainChanged: (topic, chainId) =>
      kit.emitSessionEvent({
        topic,
        event: { name: 'chainChanged', data: chainId },
        chainId: `eip155:${String(chainId)}`,
      }),
    destroy: () => core.relayer.transportClose(),
  };
  return port;
}

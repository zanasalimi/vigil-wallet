import { EventEmitter } from 'node:events';

import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { SessionGoneError } from './errors';
import type { SessionRequest } from './requests';
import { createWalletKitPort, onRelayConnected } from './walletKitAdapter';

jest.mock('@walletconnect/react-native-compat', () => ({}));

const mockRespond = jest.fn();
const mockCleanup = jest.fn();
const mockPendingDelete = jest.fn(() => Promise.resolve());
let mockHasPending = true;
let mockCleanupAvailable = true;
const mockOutgoing = {
  pair: jest.fn(() => Promise.resolve()),
  approveSession: jest.fn(() => Promise.resolve({ topic: 't', expiry: 1 })),
  rejectSession: jest.fn(() => Promise.resolve()),
  disconnectSession: jest.fn(() => Promise.resolve()),
  emitSessionEvent: jest.fn(() => Promise.resolve()),
};
const mockKitEvents = new EventEmitter();
const mockSignEvents = new EventEmitter();
const account = '0x52908400098527886E0F7030069857D2E4169EE7';

jest.mock('@reown/walletkit', () => ({
  WalletKit: {
    init: () => {
      // The relayer subscribes to the network through this global while the client starts.
      (
        globalThis as { NetInfo?: { addEventListener(l: () => void): () => void } }
      ).NetInfo?.addEventListener(() => undefined);
      return Promise.resolve({
        on: (event: string, listener: (...args: unknown[]) => void) =>
          mockKitEvents.on(event, listener),
        off: (event: string, listener: (...args: unknown[]) => void) =>
          mockKitEvents.off(event, listener),
        engine: {
          signClient: { events: mockSignEvents, pendingRequest: { delete: mockPendingDelete } },
          ...(mockCleanupAvailable ? { cleanupAfterResponse: mockCleanup } : {}),
        },
        respondSessionRequest: mockRespond,
        getPendingSessionRequests: () => [
          {
            id: 5,
            topic: 't1',
            params: { request: { method: 'personal_sign', params: ['secret'] } },
          },
          ...(mockHasPending ? [{ id: 8, topic: 't9', params: { request: {} } }] : []),
        ],
        ...mockOutgoing,
        getActiveSessions: () => ({
          t1: {
            topic: 't1',
            expiry: 99,
            namespaces: {
              eip155: { accounts: [`eip155:11155111:${account}`, `eip155:84532:${account}`] },
            },
            peer: { metadata: { url: 'https://app.example.org' } },
          },
          t2: {
            topic: 't2',
            expiry: 99,
            namespaces: {},
            peer: { metadata: { url: 'https://x.example' } },
          },
        }),
      });
    },
  },
}));

const scheduler: Scheduler = { nowMs: () => 0, after: () => () => undefined };
const section: PersonaSection = { read: () => ({}), write: () => Promise.resolve() };
const deps = {
  projectId: '0123456789abcdef0123456789abcdef',
  metadata: { name: 'Vigil', description: 'd', url: 'https://example.org', icons: [] },
};

async function port() {
  return createWalletKitPort(new PersonaStorage(section, scheduler, () => 1), deps);
}

describe('the port over the client', () => {
  it('maps a proposal and its Verify result', async () => {
    const received = jest.fn();
    (await port()).on('proposal', received);
    mockKitEvents.emit('session_proposal', {
      id: 7,
      params: {
        proposer: { metadata: { name: 'Example', url: 'https://app.example.org' } },
        requiredNamespaces: {},
        optionalNamespaces: {},
      },
      verifyContext: {
        verified: { origin: 'https://app.example.org', validation: 'VALID', verifyUrl: '' },
      },
    });
    expect(received).toHaveBeenCalledWith({
      id: 7,
      proposal: {
        proposer: { name: 'Example', url: 'https://app.example.org' },
        verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
        requiredNamespaces: {},
        optionalNamespaces: {},
      },
    });
  });

  it('lists the requests the client holds by topic and id, without their contents', async () => {
    expect((await port()).pendingRequests()).toEqual([
      { topic: 't1', id: 5 },
      { topic: 't9', id: 8 },
    ]);
  });

  it('maps a request, keeping the expiry only when the dapp sent one', async () => {
    const received = jest.fn<undefined, [SessionRequest]>();
    (await port()).on('request', received);
    mockKitEvents.emit('session_request', {
      id: 3,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['a'], expiryTimestamp: 50 },
      },
      verifyContext: {
        verified: { origin: 'https://app.example.org', validation: 'INVALID', verifyUrl: '' },
      },
    });
    mockKitEvents.emit('session_request', {
      id: 4,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [] } },
      verifyContext: {
        verified: {
          origin: 'https://app.example.org',
          validation: 'VALID',
          isScam: true,
          verifyUrl: '',
        },
      },
    });
    expect(received).toHaveBeenNthCalledWith(1, {
      topic: 't1',
      id: 3,
      chainId: 'eip155:1',
      method: 'personal_sign',
      params: ['a'],
      expiryTimestamp: 50,
      verify: { validation: 'INVALID', isScam: false },
    });
    expect(received.mock.calls[1]?.[0]?.verify).toEqual({ validation: 'VALID', isScam: true });
    expect(received.mock.calls[1]?.[0]).toBeDefined();
    expect(received.mock.calls[1]?.[0] && 'expiryTimestamp' in received.mock.calls[1][0]).toBe(
      false,
    );
  });

  it('reports deleted and expired sessions through one event', async () => {
    const ended = jest.fn();
    const off = (await port()).on('ended', ended);
    mockKitEvents.emit('session_delete', { id: 1, topic: 'a' });
    mockSignEvents.emit('session_expire', { topic: 'b' });
    expect(ended.mock.calls).toEqual([
      [{ topic: 'a', reason: 'deleted' }],
      [{ topic: 'b', reason: 'expired' }],
    ]);
    off();
    mockKitEvents.emit('session_delete', { id: 1, topic: 'c' });
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('answers requests as JSON-RPC results and errors', async () => {
    const p = await port();
    await p.respond('t1', 3, { result: '0xhash' });
    await p.respond('t1', 4, { error: { code: 4001, message: 'User rejected the request' } });
    expect(mockRespond).toHaveBeenNthCalledWith(1, {
      topic: 't1',
      response: { id: 3, jsonrpc: '2.0', result: '0xhash' },
    });
    expect(mockRespond).toHaveBeenNthCalledWith(2, {
      topic: 't1',
      response: {
        id: 4,
        jsonrpc: '2.0',
        error: { code: 4001, message: 'User rejected the request' },
      },
    });
  });

  it('lists sessions with an eip155 account and skips the rest', async () => {
    expect((await port()).activeSessions()).toEqual([
      {
        topic: 't1',
        expiry: 99,
        chains: [11155111, 84532],
        account,
        peerUrl: 'https://app.example.org',
      },
    ]);
  });

  describe('the relay connection', () => {
    it('tells a listener each time the relay connects, until it is removed', () => {
      const events = new EventEmitter();
      const handler = jest.fn();
      const off = onRelayConnected({ relayer: { events } } as never, handler);
      events.emit('relayer_connect');
      events.emit('relayer_disconnect');
      events.emit('relayer_connect');
      expect(handler).toHaveBeenCalledTimes(2);
      off();
      events.emit('relayer_connect');
      expect(handler).toHaveBeenCalledTimes(2);
    });
  });

  describe('the network listener the relayer registers', () => {
    afterEach(() => {
      Reflect.deleteProperty(globalThis, 'NetInfo');
    });

    it('is removed on destroy, and the global is left as it was found', async () => {
      const unsubscribe = jest.fn();
      const addEventListener = jest.fn(() => unsubscribe);
      Reflect.set(globalThis, 'NetInfo', { addEventListener });
      const p = await port();
      expect(addEventListener).toHaveBeenCalledTimes(1);
      expect(Reflect.get(Reflect.get(globalThis, 'NetInfo') as object, 'addEventListener')).toBe(
        addEventListener,
      );
      expect(unsubscribe).not.toHaveBeenCalled();
      await p.destroy();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('a request whose session no longer exists', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockHasPending = true;
      mockCleanupAvailable = true;
    });

    it('is reported as a gone session when the client says the topic does not exist', async () => {
      mockRespond.mockRejectedValueOnce(
        new Error("No matching key. session topic doesn't exist: t9"),
      );
      await expect((await port()).respond('t9', 8, { result: '0x' })).rejects.toBeInstanceOf(
        SessionGoneError,
      );
    });

    it('keeps any other failure as it was', async () => {
      mockRespond.mockRejectedValueOnce(new Error('relay down'));
      await expect((await port()).respond('t9', 8, { result: '0x' })).rejects.toThrow('relay down');
    });

    it('is removed through the client cleanup, which also lets the queue move on', async () => {
      await (await port()).discardRequest('t9', 8);
      expect(mockCleanup).toHaveBeenCalledWith({
        topic: 't9',
        response: expect.objectContaining({ id: 8 }) as unknown,
      });
      expect(mockPendingDelete).not.toHaveBeenCalled();
    });

    it('is removed from the client store directly when the cleanup is not there', async () => {
      mockCleanupAvailable = false;
      await (await port()).discardRequest('t9', 8);
      expect(mockPendingDelete).toHaveBeenCalledWith(8, expect.objectContaining({ code: 6000 }));
    });

    it('does nothing when the client no longer holds it', async () => {
      mockHasPending = false;
      await (await port()).discardRequest('t9', 8);
      expect(mockCleanup).not.toHaveBeenCalled();
      expect(mockPendingDelete).not.toHaveBeenCalled();
    });

    it('leaves a request with the same id on another session alone', async () => {
      await (await port()).discardRequest('t-other', 8);
      expect(mockCleanup).not.toHaveBeenCalled();
      expect(mockPendingDelete).not.toHaveBeenCalled();
    });

    it('is not touched after destroy', async () => {
      const p = await port();
      await p.destroy();
      await p.discardRequest('t9', 8);
      expect(mockCleanup).not.toHaveBeenCalled();
      expect(mockPendingDelete).not.toHaveBeenCalled();
    });
  });

  describe('after destroy', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('sends nothing to the relay: a late reply must not reconnect for the old persona', async () => {
      const p = await port();
      await p.destroy();
      await p.respond('t1', 3, { result: '0xhash' });
      await p.disconnect('t1');
      await p.emitChainChanged('t1', 1);
      await p.pair('wc:abc@2');
      await p.rejectSession(7);
      await expect(
        p.approveSession({
          id: 7,
          namespaces: { eip155: { accounts: [], methods: [], events: [], chains: [] } },
        }),
      ).rejects.toThrow('core_shut_down');
      expect(mockRespond).not.toHaveBeenCalled();
      for (const call of Object.values(mockOutgoing)) expect(call).not.toHaveBeenCalled();
    });

    it('still sends before destroy', async () => {
      const p = await port();
      await p.respond('t1', 3, { result: '0xhash' });
      await p.disconnect('t1');
      expect(mockRespond).toHaveBeenCalledTimes(1);
      expect(mockOutgoing.disconnectSession).toHaveBeenCalledTimes(1);
    });
  });
});

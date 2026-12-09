import { Core } from '@walletconnect/core';

import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import {
  createWalletKitPort,
  isolateCore,
  shutDownCore,
  type WalletKitFactoryDeps,
} from './walletKitAdapter';

jest.mock('@walletconnect/react-native-compat', () => ({}));

const mockNetwork: { notify: ((connected: boolean) => void) | null } = { notify: null };
jest.mock('@walletconnect/utils', () => ({
  ...jest.requireActual<object>('@walletconnect/utils'),
  subscribeToNetworkChange: (notify: (connected: boolean) => void) => {
    mockNetwork.notify = notify;
  },
}));

const scheduler: Scheduler = { nowMs: () => 0, after: () => () => undefined };
const section: PersonaSection = { read: () => ({}), write: () => Promise.resolve() };

function newCore(own: PersonaStorage): InstanceType<typeof Core> {
  // The client types its storage as an abstract class; PersonaStorage matches its shape.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  return new Core({ projectId, storage: own });
}

function storage(): PersonaStorage {
  return new PersonaStorage(section, scheduler, () => 1_000);
}

const projectId = '0123456789abcdef0123456789abcdef';
const metadata = {
  name: 'Vigil',
  description: 'Self-custody wallet',
  url: 'https://example.org',
  icons: [],
};

describe('against the real WalletConnect core', () => {
  beforeAll(() => {
    isolateCore();
  });

  it('uses exactly the storage it is given', () => {
    const own = storage();
    const core = newCore(own);
    expect(core.storage).toBe(own);
  });

  it('writes the keys the pruning rules look for', () => {
    const core = newCore(storage());
    // storageKey exists at runtime but is not in the published types.
    expect(Reflect.get(core.relayer.messages, 'storageKey')).toBe('wc@2:core:0.3//messages');
    expect(Reflect.get(core.history, 'storageKey')).toBe('wc@2:core:0.3//history');
  });
});

describe('persona isolation inside one process', () => {
  it('gives two cores their own storage instead of sharing the first', () => {
    isolateCore();
    const first = storage();
    const second = storage();
    const coreA = newCore(first);
    const coreB = newCore(second);
    expect(coreA.storage).toBe(first);
    expect(coreB.storage).toBe(second);
    expect(coreB.relayer).not.toBe(coreA.relayer);
  });

  it('fails closed when the isolation flag cannot be set', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'process');
    Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true });
    try {
      expect(() => {
        isolateCore();
      }).toThrow('core_isolation_unavailable');
    } finally {
      if (original !== undefined) Object.defineProperty(globalThis, 'process', original);
    }
  });
});

describe('createWalletKitPort', () => {
  it('refuses to build a client without a valid project id and never echoes the value', async () => {
    const deps: WalletKitFactoryDeps = { projectId: 'not-valid-id', metadata };
    await expect(createWalletKitPort(storage(), deps)).rejects.toThrow('project_id_missing');
    await expect(createWalletKitPort(storage(), deps)).rejects.not.toThrow('not-valid-id');
  });
});

describe('shutDownCore', () => {
  beforeAll(() => {
    isolateCore();
  });

  it('closes the socket, stops the heartbeat and drops the relayer listeners', async () => {
    const core = newCore(storage());
    const closed = jest.spyOn(core.relayer, 'transportClose').mockResolvedValue();
    const stopped = jest.spyOn(core.heartbeat, 'stop');
    const message = jest.fn();
    core.relayer.events.on('relayer_message', message);
    await shutDownCore(core);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(stopped).toHaveBeenCalledTimes(1);
    core.relayer.events.emit('relayer_message', {});
    expect(message).not.toHaveBeenCalled();
  });

  it('still stops the heartbeat when the socket will not close', async () => {
    const core = newCore(storage());
    jest.spyOn(core.relayer, 'transportClose').mockRejectedValue(new Error('socket'));
    const stopped = jest.spyOn(core.heartbeat, 'stop');
    await expect(shutDownCore(core)).rejects.toThrow('socket');
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  describe('once shut down', () => {
    async function startedCore() {
      const core = newCore(storage());
      await core.relayer.init();
      await new Promise((resolve) => setImmediate(resolve));
      return core;
    }

    it('does not reopen the relay when the network comes back', async () => {
      const core = await startedCore();
      const open = jest.spyOn(core.relayer, 'transportOpen').mockResolvedValue();
      const connect = jest.spyOn(
        core.relayer as unknown as { connect(): Promise<void> },
        'connect',
      );
      await shutDownCore(core);
      mockNetwork.notify?.(false);
      mockNetwork.notify?.(true);
      await new Promise((resolve) => setImmediate(resolve));
      expect(open).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    });

    it('closes a connection that was still being made when it shut down', async () => {
      const core = await startedCore();
      const socket = { readyState: 0 };
      const disconnect = jest.fn(() => Promise.resolve());
      Reflect.set(core.relayer, 'provider', {
        connection: { socket },
        disconnect,
        on: jest.fn(),
        off: jest.fn(),
      });
      let finishConnecting: () => void = () => undefined;
      Reflect.set(
        core.relayer,
        'connectPromise',
        new Promise<void>((resolve) => {
          finishConnecting = resolve;
        }),
      );
      const closing = shutDownCore(core);
      await new Promise((resolve) => setImmediate(resolve));
      // The socket opens after the close was asked for, which is the case being guarded.
      socket.readyState = 1;
      finishConnecting();
      await closing;
      expect(disconnect).toHaveBeenCalledTimes(1);
    });

    it('does not wait for a connection that never finishes', async () => {
      const core = await startedCore();
      jest.useFakeTimers();
      try {
        Reflect.set(core.relayer, 'connectPromise', new Promise<void>(() => undefined));
        const closing = shutDownCore(core);
        await jest.advanceTimersByTimeAsync(2_000);
        await expect(closing).resolves.toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it('forgets the keys and subscriptions it held', async () => {
      const core = await startedCore();
      core.crypto.keychain.keychain.set('key', 'secret');
      core.relayer.subscriber.subscriptions.set('id', {} as never);
      await shutDownCore(core);
      expect(core.crypto.keychain.keychain.size).toBe(0);
      expect(core.relayer.subscriber.subscriptions.size).toBe(0);
    });

    it('refuses a late publish instead of reconnecting for it', async () => {
      const core = await startedCore();
      const connect = jest.spyOn(
        core.relayer as unknown as { connect(): Promise<void> },
        'connect',
      );
      await shutDownCore(core);
      await expect(core.relayer.publish('topic', 'message')).rejects.toThrow('core_shut_down');
      await expect(core.relayer.transportOpen()).rejects.toThrow('core_shut_down');
      expect(connect).not.toHaveBeenCalled();
      expect(core.relayer.transportExplicitlyClosed).toBe(true);
    });
  });
});

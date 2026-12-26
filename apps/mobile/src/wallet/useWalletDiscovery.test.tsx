import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { DiscoverWalletsResult } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, controllableDevice, testServices } from '../../test/fakes/services';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from './context';
import type { WalletServices } from './services';
import { useWalletDiscovery, type DiscoverySource } from './useWalletDiscovery';
import { enabledChains, defaultSettings } from './settings';

const addressesFrom = (digit: string) =>
  Array.from({ length: 16 }, (_, at) => `0x${digit.repeat(38)}${String(at + 10)}`);
const normal = addressesFrom('1');
const duress = addressesFrom('2');
const chains = enabledChains(defaultSettings).length;

interface ChainAnswers {
  used?: readonly string[];
  funded?: readonly string[];
  failing?: () => boolean;
}

function chain(answers: ChainAnswers = {}) {
  const log: string[] = [];
  const reader = (url: string) =>
    fakeReader(url, {
      head: () => Promise.resolve({ number: 10n, timestamp: 1n, baseFeePerGas: 1n }),
      balance: (address) => {
        log.push(`balance ${address}`);
        if (answers.failing?.() === true) return Promise.reject(new Error('down'));
        return Promise.resolve(answers.funded?.includes(address) === true ? 1n : 0n);
      },
      transactionCount: (address) => {
        log.push(`nonce ${address}`);
        return Promise.resolve(answers.used?.includes(address) === true ? 1 : 0);
      },
    });
  return { log, access: accessWith([reader('a'), reader('b')]) };
}

function signer(
  addresses: readonly string[],
  result: DiscoverWalletsResult = { status: 'done', added: [] },
) {
  const source = {
    addresses: jest.fn<Promise<string[] | null>, []>(() => Promise.resolve([...addresses])),
    discover: jest.fn<Promise<DiscoverWalletsResult>, [string[], boolean[]]>(() =>
      Promise.resolve(result),
    ),
  } satisfies DiscoverySource;
  return source;
}

const found: DiscoverWalletsResult = {
  status: 'done',
  added: [
    {
      id: 1 as never,
      kind: 'derived',
      name: 'Wallet 2',
      address: normal[1] ?? '',
      canSign: true,
      ownsVault: false,
      accountIndex: 1,
    },
  ],
};

async function mount(services: WalletServices, source: DiscoverySource, pending = true) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  const view = await renderHook(
    ({ wanted }: { wanted: boolean }) => {
      useWalletDiscovery(wanted, source);
    },
    { wrapper, initialProps: { wanted: pending } },
  );
  await settle();
  return view;
}

async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 400; turn += 1) await Promise.resolve();
  });
}

describe('useWalletDiscovery', () => {
  it('tells the signer which of the sixteen addresses have sent or hold anything', async () => {
    const net = chain({ used: [normal[1] ?? ''], funded: [normal[3] ?? ''] });
    const source = signer(normal, found);
    const services = testServices({ access: net.access });
    await mount(services, source);
    expect(source.discover).toHaveBeenCalledTimes(1);
    const [asked, activity] = source.discover.mock.calls[0] ?? [[], []];
    expect(asked).toEqual(normal);
    expect(activity).toHaveLength(16);
    expect(activity.flatMap((used, at) => (used ? [at] : []))).toEqual([1, 3]);
    expect(services.persona.get().restoreNote).toBe('pending');
  });

  it('says nothing about a restore when no other wallet turns up', async () => {
    const source = signer(normal);
    const services = testServices({ access: chain().access });
    await mount(services, source);
    expect(source.discover).toHaveBeenCalledTimes(1);
    expect(services.persona.get()).toEqual(emptyPersona);
  });

  it('asks the chain the same questions whatever the persona and whatever it finds', async () => {
    const shape = async (addresses: readonly string[], answers: ChainAnswers) => {
      const net = chain(answers);
      await mount(testServices({ access: net.access }), signer(addresses));
      return net.log.map((line) => `${line.split(' ')[0] ?? ''} ${line.slice(-2)}`).sort();
    };
    const first = await shape(normal, { used: normal, funded: normal });
    const second = await shape(duress, {});
    expect(second).toEqual(first);
    // Two sources, a nonce and a balance, for every address on every chain.
    expect(first).toHaveLength(16 * 2 * 2 * chains);
  });

  it('does nothing once discovery has run', async () => {
    const net = chain();
    const source = signer(normal);
    await mount(testServices({ access: net.access }), source, false);
    expect(source.addresses).not.toHaveBeenCalled();
    expect(net.log).toEqual([]);
  });

  it('runs once while it is pending, however often the screen draws', async () => {
    const source = signer(normal);
    const view = await mount(testServices({ access: chain().access }), source);
    await view.rerender({ wanted: true });
    await settle();
    expect(source.discover).toHaveBeenCalledTimes(1);
  });

  it('leaves discovery pending when a read fails, and tries again when the phone is back online', async () => {
    let down = true;
    const device = controllableDevice();
    const source = signer(normal);
    await mount(testServices({ access: chain({ failing: () => down }).access, device }), source);
    expect(source.discover).not.toHaveBeenCalled();
    down = false;
    await act(() => {
      device.set(false);
      device.set(true);
    });
    await settle();
    expect(source.discover).toHaveBeenCalledTimes(1);
  });

  it('leaves discovery pending with too few sources to ask', async () => {
    const source = signer(normal);
    await mount(testServices({ access: accessWith([]) }), source);
    expect(source.discover).not.toHaveBeenCalled();
  });

  it('leaves a persona as it was when the signer refuses the answers', async () => {
    const source = signer(normal, { status: 'locked' });
    const services = testServices({ access: chain().access });
    await mount(services, source);
    expect(services.persona.get()).toEqual(emptyPersona);
  });

  it('drops the answers when the screen has gone', async () => {
    let answer: (value: string[] | null) => void = () => undefined;
    const source = signer(normal);
    source.addresses.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const view = await mount(testServices({ access: chain().access }), source);
    await view.unmount();
    answer([...normal]);
    await settle();
    expect(source.discover).not.toHaveBeenCalled();
  });

  it('keeps the wallet usable when the signer is not there', async () => {
    const source = signer(normal);
    source.addresses.mockRejectedValue(new Error('gone'));
    const persona = createStore(emptyPersona);
    await mount(testServices({ access: chain().access, persona }), source);
    expect(persona.get()).toEqual(emptyPersona);
  });
});

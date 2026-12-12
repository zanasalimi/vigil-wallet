import { act, render, screen } from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';
import type { Address } from 'viem';

import type { PairedState } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testServices, unavailableVaultCore } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import type { Alert } from '../alerts/types';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount, WalletServices } from '../wallet/services';
import type { GuardianController } from './controller';
import { useGuardian } from './useGuardian';

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: own, name: 'G' };

const paired: PairedState = {
  peer: {
    role: 'guardian',
    own,
    peer: main,
    peerLabel: 'iPhone 15',
    chainId: '84532',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
    createdAt: '1765000000',
  },
  vaults: [
    {
      chainId: '84532',
      safe: '0x1111111111111111111111111111111111111111',
      delay: '0x2222222222222222222222222222222222222222',
      canceller: '0x3333333333333333333333333333333333333333',
      guardian: own,
      owner: main,
    },
  ],
};

const controllers: GuardianController[] = [];
const foreground: ((state: AppStateStatus) => void)[] = [];
const removed = jest.fn();

function Probe() {
  const { state, controller } = useGuardian(account);
  controllers.push(controller);
  return (
    <>
      <Text testID="stage">{state.stage.kind}</Text>
      <Text testID="peer">{state.peerLabel ?? 'none'}</Text>
    </>
  );
}

function setup(pairing: PairedState = paired) {
  const readers = [0, 1].map(() =>
    fakeReader('https://a.example', {
      head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
      balance: () => Promise.resolve(10n ** 18n),
    }),
  );
  const vault = fakeVault({ mode: 'guardian', paired: pairing });
  const read = jest.fn(() => pairing);
  vault.paired = read;
  const services = testServices({
    vault,
    access: accessWith(readers),
    vaultCore: {
      ...unavailableVaultCore,
      verify: () => ({ kind: 'mismatch', field: 'notDeployed' }),
    },
  });
  return { services, read };
}

function vaultAlert(key: string): Alert {
  return {
    key,
    kind: 'vault_withdrawal_queued',
    level: 'caution',
    chainId: 84532,
    address: '0x2222222222222222222222222222222222222222',
    role: 'vault',
    nonce: '6',
    flagId: '1',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 0,
    lastSeenMs: 0,
    handledAtMs: null,
    expectedUntilMs: null,
  };
}

function mount(services: WalletServices) {
  return render(
    <WalletProvider services={services}>
      <Probe />
    </WalletProvider>,
  );
}

describe('useGuardian', () => {
  beforeEach(() => {
    controllers.length = 0;
    foreground.length = 0;
    removed.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      foreground.push(listener);
      return { remove: removed };
    });
  });

  it('reads the pairing and the vault when the screen opens', async () => {
    const { services, read } = setup();
    await mount(services);
    await act(() => undefined);
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('peer')).toHaveTextContent('iPhone 15');
    expect(screen.getByTestId('stage')).toHaveTextContent('waiting');
  });

  it('shows the not-paired state for a phone with no pairing', async () => {
    const { services } = setup({ peer: null, vaults: [] });
    await mount(services);
    await act(() => undefined);
    expect(screen.getByTestId('stage')).toHaveTextContent('not-paired');
  });

  it('reads again when the app returns to the foreground, and only then', async () => {
    const { services, read } = setup();
    const view = await mount(services);
    await act(() => undefined);
    const before = read.mock.calls.length;
    await act(() => {
      foreground.forEach((listener) => {
        listener('background');
      });
    });
    expect(read).toHaveBeenCalledTimes(before);
    await act(() => {
      foreground.forEach((listener) => {
        listener('active');
      });
    });
    expect(read.mock.calls.length).toBe(before + 1);
    await view.unmount();
    expect(removed).toHaveBeenCalled();
  });

  it('reads again when news about a vault arrives, which is what a push wake leads to', async () => {
    const { services, read } = setup();
    await mount(services);
    await act(() => undefined);
    const before = read.mock.calls.length;
    await act(() => {
      services.persona.set((data) => ({ ...data, alerts: { ...data.alerts, missed: true } }));
    });
    expect(read.mock.calls.length).toBe(before);
    await act(() => {
      services.persona.set((data) => ({
        ...data,
        alerts: { ...data.alerts, items: [vaultAlert('vault_withdrawal_queued|84532|0xd|6')] },
      }));
    });
    expect(read.mock.calls.length).toBe(before + 1);
  });

  it('uses one controller for the whole unlock, so a stop in progress survives a remount', async () => {
    const { services } = setup();
    const first = await mount(services);
    await act(() => undefined);
    await first.unmount();
    await mount(services);
    await act(() => undefined);
    expect(controllers.length).toBeGreaterThan(1);
    expect(new Set(controllers).size).toBe(1);
  });

  it('uses a new controller for the next unlock', async () => {
    const one = setup().services;
    const other = setup().services;
    await mount(one);
    await mount(other);
    expect(new Set(controllers).size).toBe(2);
  });
});

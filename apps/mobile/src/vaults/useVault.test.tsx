import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { Address } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testServices, unavailableVaultCore } from '../../test/fakes/services';
import { emptyPersona, saveVault, setPendingVault } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { useVault } from './useVault';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: owner, name: 'A' };
const config = {
  chainId: 84532,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  owner,
  guardian,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
} as const;

function Probe() {
  const { state } = useVault(account);
  return <Text testID="stage">{state.stage.kind}</Text>;
}

function reader() {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    balance: () => Promise.resolve(10n ** 18n),
    call: () => Promise.reject(new Error('not read in this test')),
  });
}

describe('useVault', () => {
  it('checks a creation that was signed before the app closed, and shows it once verified', async () => {
    const persona = createStore(
      setPendingVault(emptyPersona, {
        config,
        guardianLabel: 'Sara',
        hash: `0x${'ab'.repeat(32)}`,
        startedAtMs: 1,
      }),
    );
    const services = testServices({
      persona,
      access: accessWith([reader(), reader()]),
      vaultCore: { ...unavailableVaultCore, verify: () => ({ kind: 'protected' }) },
    });
    await render(
      <WalletProvider services={services}>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('stage')).toHaveTextContent('ready');
    });
    expect(persona.get().pendingVaults).toEqual([]);
    expect(persona.get().vaults).toHaveLength(1);
  });

  it('shows no vault when there is nothing to resume', async () => {
    await render(
      <WalletProvider services={testServices()}>
        <Probe />
      </WalletProvider>,
    );
    expect(screen.getByTestId('stage')).toHaveTextContent('none');
  });

  it('reads the chain again at once when a stop from the guardian phone arrives as an alert', async () => {
    const persona = createStore(
      saveVault(emptyPersona, {
        config,
        guardianLabel: 'Sara',
        createdBlock: 95n,
        createdAtMs: 1,
        watchedAtMs: null,
        queuedHere: [],
        tested: true,
      }),
    );
    const heads = jest.fn(() =>
      Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    );
    const counted = () =>
      fakeReader('https://a.example', {
        head: heads,
        balance: () => Promise.resolve(10n ** 18n),
        call: () => Promise.reject(new Error('not read in this test')),
      });
    const services = testServices({ persona, access: accessWith([counted(), counted()]) });
    await render(
      <WalletProvider services={services}>
        <Probe />
      </WalletProvider>,
    );
    await act(() => undefined);
    const before = heads.mock.calls.length;
    await act(() => {
      persona.set((data) => ({
        ...data,
        alerts: { ...data.alerts, missed: true },
      }));
    });
    expect(heads.mock.calls.length).toBe(before);
    await act(() => {
      persona.set((data) => ({
        ...data,
        alerts: {
          ...data.alerts,
          items: [
            {
              key: `vault_config_changed|84532|${config.delay}|delay_nonce_set:6`,
              kind: 'vault_config_changed',
              level: 'caution',
              chainId: 84532,
              address: config.delay,
              role: 'vault',
              nonce: 'delay_nonce_set:6',
              flagId: '1',
              blockNumber: 1n,
              facts: {},
              state: 'open',
              count: 1,
              firstSeenMs: 0,
              lastSeenMs: 0,
              handledAtMs: null,
              expectedUntilMs: null,
            },
          ],
        },
      }));
    });
    await waitFor(() => {
      expect(heads.mock.calls.length).toBeGreaterThan(before);
    });
  });
});

import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import { encodeLocator } from '../locator';
import type { VaultsService } from '../service';
import { AddVaultScreen } from './AddVaultScreen';

const safe = '0x5aFE5aFE5aFE5aFE5aFE5aFE5aFE5aFE5aFEc0de';
const nowSecs = 1_800_000_000;

let feed: (data: string) => void = () => undefined;
async function setup(service: Partial<VaultsService>) {
  const fake = fakeVaultsService(service);
  await render(
    <WalletProvider services={testServices()}>
      <VaultsProvider service={fake}>
        <AddVaultScreen
          permission="granted"
          onRequestPermission={jest.fn()}
          renderCamera={(onCode) => {
            feed = onCode;
            return <Text>camera</Text>;
          }}
          readText={() => Promise.resolve('')}
          onFinish={jest.fn()}
          onBack={jest.fn()}
          onOpenWallet={jest.fn()}
        />
      </VaultsProvider>
    </WalletProvider>,
  );
}

describe('AddVaultScreen', () => {
  it('looks the vault up for a good code and lists what this wallet is on', async () => {
    const addVaultByAddress = jest.fn().mockResolvedValue({
      ok: true,
      value: [{ id: '84532:x', role: 'owner', name: 'Vault 0x5aFE…c0de', network: 'Base Sepolia' }],
    });
    await setup({ addVaultByAddress });
    const made = encodeLocator({ chainId: 84532, safe, now: nowSecs });
    await act(() => {
      feed(made.text);
    });
    expect(addVaultByAddress).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Vault 0x5aFE…c0de')).toBeOnTheScreen();
  });

  it('adds nothing for an expired code and never asks the chain', async () => {
    const addVaultByAddress = jest.fn();
    await setup({ addVaultByAddress });
    const old = encodeLocator({ chainId: 84532, safe, now: nowSecs - 3600 });
    await act(() => {
      feed(old.text);
    });
    expect(addVaultByAddress).not.toHaveBeenCalled();
    expect(
      screen.getByText('That code expired. Ask the old phone for a new one.'),
    ).toBeOnTheScreen();
  });

  it('adds nothing for a forged code and never asks the chain', async () => {
    const addVaultByAddress = jest.fn();
    await setup({ addVaultByAddress });
    const made = encodeLocator({ chainId: 84532, safe, now: nowSecs });
    const forged = made.text.replace(safe, '0x1111111111111111111111111111111111111111');
    await act(() => {
      feed(forged);
    });
    expect(addVaultByAddress).not.toHaveBeenCalled();
    expect(screen.getByText("That code doesn't add up. Ask for a new one.")).toBeOnTheScreen();
  });

  it('ignores text that is not a code and keeps scanning', async () => {
    const addVaultByAddress = jest.fn();
    await setup({ addVaultByAddress });
    await act(() => {
      feed('https://example.com');
    });
    expect(addVaultByAddress).not.toHaveBeenCalled();
    expect(screen.getByText("That isn't a vault code.")).toBeOnTheScreen();
  });

  it('says nothing was added when the wallet is not on the vault', async () => {
    const addVaultByAddress = jest.fn().mockResolvedValue({ ok: true, value: [] });
    await setup({ addVaultByAddress });
    const made = encodeLocator({ chainId: 84532, safe, now: nowSecs });
    await act(() => {
      feed(made.text);
    });
    expect(
      screen.getByText('This wallet is not on that vault, so nothing was added.'),
    ).toBeOnTheScreen();
  });

  it('says so when the network cannot be reached', async () => {
    const addVaultByAddress = jest.fn().mockResolvedValue({ ok: false, reason: 'offline' });
    await setup({ addVaultByAddress });
    const made = encodeLocator({ chainId: 84532, safe, now: nowSecs });
    await act(() => {
      feed(made.text);
    });
    expect(screen.getByText(/Couldn't reach the network/)).toBeOnTheScreen();
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { ReactNode } from 'react';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { MigrationScreen } from './MigrationScreen';
import { RecoveryScreen } from './RecoveryScreen';
import { RestoreScreen } from './RestoreScreen';

function inApp(service: VaultsService, children: ReactNode, vault = fakeVault({})) {
  return render(
    <WalletProvider services={testServices({ vault })}>
      <VaultsProvider service={service}>{children}</VaultsProvider>
    </WalletProvider>,
  );
}

let feed: (data: string) => void = () => undefined;
const restoreProps = {
  permission: 'granted',
  onRequestPermission: jest.fn(),
  renderCamera: (onCode: (data: string) => void) => {
    feed = onCode;
    return <Text>camera</Text>;
  },
  readText: () => Promise.resolve(''),
  onJoinNew: jest.fn(),
  onClose: jest.fn(),
} as const;

describe('RestoreScreen', () => {
  it('asks for the words first on a phone that has none, then scans', async () => {
    const service = fakeVaultsService({ restoreNeedsWords: () => Promise.resolve(true) });
    const vault = fakeVault({});
    await inApp(service, <RestoreScreen {...restoreProps} />, vault);
    expect(await screen.findByText('Enter your guardian words first')).toBeOnTheScreen();
    expect(vault.calls).toContain('setScreenSecure:true');
    await fireEvent.press(screen.getByText('Enter guardian words'));
    expect(await screen.findByText('camera')).toBeOnTheScreen();
  });

  it('says the guard is back after a good scan', async () => {
    const service = fakeVaultsService({
      restoreVault: () => Promise.resolve({ ok: true, value: { ownerName: 'Ana' } }),
    });
    await inApp(service, <RestoreScreen {...restoreProps} />);
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(await screen.findByText("You're guarding Ana's vault again")).toBeOnTheScreen();
  });

  it('says the phone is full when the core refuses', async () => {
    const service = fakeVaultsService({
      restoreVault: () => Promise.resolve({ ok: false, reason: 'guarding-full' }),
    });
    await inApp(service, <RestoreScreen {...restoreProps} />);
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(await screen.findByText(/This phone is guarding 8 vaults/)).toBeOnTheScreen();
  });
});

describe('RecoveryScreen', () => {
  const candidate = { id: 'a', role: 'owner', name: 'Savings', network: 'Base Sepolia' } as const;

  it('lists what was found and marks one confirmed through the native window', async () => {
    const verifyCandidate = jest.fn(() => Promise.resolve({ ok: true, value: undefined } as const));
    const service = fakeVaultsService({
      discoverVaults: () => Promise.resolve({ ok: true, value: [candidate] }),
      verifyCandidate,
    });
    await inApp(service, <RecoveryScreen onFinish={jest.fn()} />);
    await fireEvent.press(await screen.findByText('Verify'));
    expect(verifyCandidate).toHaveBeenCalledWith('a');
    expect(await screen.findByText('Confirmed')).toBeOnTheScreen();
  });

  it('leaves at once when nothing was found', async () => {
    const onFinish = jest.fn();
    await inApp(fakeVaultsService(), <RecoveryScreen onFinish={onFinish} />);
    await screen.findByTestId('empty-state', {}, { timeout: 10 }).catch(() => undefined);
    expect(onFinish).toHaveBeenCalled();
  });

  it('shows the error with Later when the network check fails', async () => {
    const service = fakeVaultsService({
      discoverVaults: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
    });
    await inApp(service, <RecoveryScreen onFinish={jest.fn()} />);
    expect(
      await screen.findByText("Couldn't check the network. You can do this later from Vaults."),
    ).toBeOnTheScreen();
  });
});

describe('MigrationScreen', () => {
  it('walks both backups in order and ends with what is still missing', async () => {
    const service = fakeVaultsService({
      runMigration: () => Promise.resolve({ ok: true, value: undefined }),
      migrationBackups: () => Promise.resolve({ wallet: true, guardian: true }),
      guardianWords: () => Promise.resolve('cancelled'),
    });
    const onBackUpWallet = jest.fn(() => Promise.resolve());
    await inApp(service, <MigrationScreen onBackUpWallet={onBackUpWallet} onOpen={jest.fn()} />);
    await fireEvent.press(screen.getByText('Continue'));
    expect(await screen.findByText('Back up your wallet words')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Back up'));
    expect(await screen.findByText('Back up your guardian words')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Back up'));
    expect(await screen.findByText('All set')).toBeOnTheScreen();
    expect(screen.getByText('Not backed up')).toBeOnTheScreen();
    expect(onBackUpWallet).toHaveBeenCalled();
  });

  it('shows the error with the vault-is-safe line when conversion fails', async () => {
    await inApp(
      fakeVaultsService(),
      <MigrationScreen onBackUpWallet={jest.fn()} onOpen={jest.fn()} />,
    );
    await fireEvent.press(screen.getByText('Continue'));
    expect(
      await screen.findByText("Couldn't finish the update. Your vault is safe. Try again."),
    ).toBeOnTheScreen();
  });
});

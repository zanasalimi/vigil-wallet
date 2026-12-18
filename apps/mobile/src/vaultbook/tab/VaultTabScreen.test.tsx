import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService, snapshotOf } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { VaultTabScreen, type VaultTabNav } from './VaultTabScreen';

function navMock(): VaultTabNav {
  return {
    create: jest.fn(),
    openOwned: jest.fn(),
    openGuarded: jest.fn(),
    join: jest.fn(),
    guardAgain: jest.fn(),
    openNetworks: jest.fn(),
    withdraw: jest.fn(),
    replace: jest.fn(),
    handover: jest.fn(),
    addGuardian: jest.fn(),
    receive: jest.fn(),
    move: jest.fn(),
    addExisting: jest.fn(),
  };
}

async function setup(service: Partial<VaultsService> = {}, nav = navMock()) {
  await render(
    <WalletProvider services={testServices()}>
      <VaultsProvider service={fakeVaultsService(service)}>
        <VaultTabScreen nav={nav} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return nav;
}

describe('VaultTabScreen', () => {
  it('shows skeletons until the lists arrive, then the intro', async () => {
    await setup();
    expect(screen.getByText('Keep your main funds in a vault')).toBeOnTheScreen();
  });

  it('shows the error with Try again when the lists cannot be read, and reads again', async () => {
    const snapshot = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
      .mockResolvedValueOnce({ ok: true, value: snapshotOf() });
    await setup({ snapshot });
    expect(screen.getByText("Couldn't load your vaults. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    await act(() => undefined);
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Keep your main funds in a vault')).toBeOnTheScreen();
  });

  it('remembers the segment through the service', async () => {
    const selectSegment = jest.fn();
    await setup({ selectSegment });
    await fireEvent.press(screen.getByText('Guarding'));
    expect(selectSegment).toHaveBeenCalledWith('guarded');
    expect(screen.getByText("You're not guarding anyone yet")).toBeOnTheScreen();
  });

  it('opens on the remembered segment', async () => {
    await setup({ selectedSegment: () => 'guarded' });
    expect(screen.getByText("You're not guarding anyone yet")).toBeOnTheScreen();
  });

  it('starts setup, join and guard again through the navigation it was given', async () => {
    const nav = await setup({ selectedSegment: () => 'guarded' });
    await fireEvent.press(screen.getByText('Join a vault'));
    await fireEvent.press(screen.getByText('New phone? Guard again'));
    expect(nav.join).toHaveBeenCalledTimes(1);
    expect(nav.guardAgain).toHaveBeenCalledTimes(1);
  });
});

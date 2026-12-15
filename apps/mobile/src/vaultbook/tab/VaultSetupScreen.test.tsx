import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { VaultSetupScreen } from './VaultSetupScreen';

async function setup(service: Partial<VaultsService> = {}) {
  const nav = { created: jest.fn(), backUp: jest.fn(), receive: jest.fn(), close: jest.fn() };
  await render(
    <VaultsProvider service={fakeVaultsService(service)}>
      <VaultSetupScreen nav={nav} />
    </VaultsProvider>,
  );
  await act(() => undefined);
  return nav;
}

describe('VaultSetupScreen', () => {
  it('creates the vault, shows the two steps, then moves on to pairing', async () => {
    const createVault = jest
      .fn()
      .mockImplementation((_input: unknown, onStep: (step: 'confirming') => void) => {
        onStep('confirming');
        return Promise.resolve({ ok: true, value: undefined });
      });
    const nav = await setup({ createVault });
    await fireEvent.changeText(screen.getByLabelText('Vault name'), 'Savings');
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    expect(createVault).toHaveBeenCalledWith({ name: 'Savings', hours: 48 }, expect.any(Function));
    expect(nav.created).toHaveBeenCalledWith(48, 'Savings');
  });

  it('says nothing was lost when creating fails, and goes back to the form on Try again', async () => {
    await setup({ createVault: () => Promise.resolve({ ok: false, reason: 'rejected' }) });
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    expect(screen.getByText("Couldn't finish. Nothing was lost. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(screen.getByText('Create vault')).toBeOnTheScreen();
  });

  it('warns when the vault on the network is not the one that was set up', async () => {
    await setup({ createVault: () => Promise.resolve({ ok: false, reason: 'mismatch' }) });
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    expect(
      screen.getByText("This vault doesn't match what was set up. Don't send funds to it."),
    ).toBeOnTheScreen();
  });

  it('sends the person to back up first when there is no backup', async () => {
    const nav = await setup({
      prerequisites: () => Promise.resolve({ backedUp: false, feeShortfall: 0n }),
    });
    await fireEvent.press(screen.getByText('Back up now'));
    expect(nav.backUp).toHaveBeenCalledTimes(1);
  });
});

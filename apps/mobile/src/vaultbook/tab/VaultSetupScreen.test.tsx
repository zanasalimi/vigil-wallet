import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { walletIdOf } from '../../../test/fakes/wallets';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { VaultSetupScreen } from './VaultSetupScreen';

async function setup(service: Partial<VaultsService> = {}, vault = fakeVault()) {
  const nav = { created: jest.fn(), backUp: jest.fn(), receive: jest.fn(), close: jest.fn() };
  const view = await render(
    <WalletProvider services={testServices({ vault })}>
      <VaultsProvider service={fakeVaultsService(service)}>
        <VaultSetupScreen nav={nav} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return Object.assign(nav, { view });
}

describe('VaultSetupScreen', () => {
  it('blocks screenshots while the vault is set up', async () => {
    const vault = fakeVault();
    const { view } = await setup({}, vault);
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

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

  it.each([
    ['offline', 'Connect to the internet to set up a vault.'],
    [
      'short-of-fee',
      'This wallet needs a little more to pay the network fee. Add some and try again.',
    ],
    ['owned-full', "This wallet can't own another vault right now. Nothing was created."],
    [
      'sources-disagree',
      "Vigil's two network sources disagree, so nothing was sent. Wait a minute and try again. If you added your own node, check it in Networks.",
    ],
  ] as const)('says why creating failed (%s)', async (reason, sentence) => {
    await setup({ createVault: () => Promise.resolve({ ok: false, reason }) });
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
  });

  it('reads the fee balance again on Try again, so a short wallet shows as short', async () => {
    const prerequisites = jest
      .fn()
      .mockResolvedValue({ backedUp: true, feeShortfall: 0n, owner: null });
    await setup({
      prerequisites,
      createVault: () => Promise.resolve({ ok: false, reason: 'short-of-fee' }),
    });
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    await fireEvent.press(screen.getByText('Try again'));
    await act(() => undefined);
    expect(prerequisites).toHaveBeenCalledTimes(2);
  });

  it('warns when the vault on the network is not the one that was set up', async () => {
    await setup({ createVault: () => Promise.resolve({ ok: false, reason: 'mismatch' }) });
    await fireEvent.press(screen.getByText('Create vault'));
    await act(() => undefined);
    expect(
      screen.getByText("This vault doesn't match what was set up. Don't send funds to it."),
    ).toBeOnTheScreen();
  });

  it('opens Receive on the wallet the vault is made from when the fee is short', async () => {
    const owner = walletIdOf(3);
    const nav = await setup({
      prerequisites: () => Promise.resolve({ backedUp: true, feeShortfall: 10n, owner }),
    });
    await fireEvent.press(screen.getByText('Receive'));
    expect(nav.receive).toHaveBeenCalledWith(owner);
  });

  it('sends the person to back up first when there is no backup', async () => {
    const nav = await setup({
      prerequisites: () => Promise.resolve({ backedUp: false, feeShortfall: 0n, owner: null }),
    });
    await fireEvent.press(screen.getByText('Back up now'));
    expect(nav.backUp).toHaveBeenCalledTimes(1);
  });
});

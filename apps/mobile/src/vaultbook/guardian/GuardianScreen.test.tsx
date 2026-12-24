import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { vaultTabCopy } from '../../copy/vaults';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { GuardianScreen } from './GuardianScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const text = vaultTabCopy.guardian;

async function setup(service: Partial<VaultsService> = {}) {
  const handlers = { onChoose: jest.fn(), onBack: jest.fn() };
  await render(
    <WalletProvider services={testServices()}>
      <VaultsProvider
        service={fakeVaultsService({
          snapshot: () =>
            Promise.resolve({
              ok: true,
              value: snapshotOf({
                owned: [vaultSummary({ id: 'a', peerName: 'Sam', delayHours: 48 })],
              }),
            }),
          ...service,
        })}
      >
        <GuardianScreen vaultId="a" {...handlers} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return handlers;
}

describe('GuardianScreen', () => {
  it('shows the current guardian and says what a change involves', async () => {
    await setup();
    expect(screen.getByText('Sam')).toBeOnTheScreen();
    expect(screen.getByTestId('role-chip')).toBeOnTheScreen();
    // The label is the guardian's phone ("Android phone", "iPhone"), not a person, so the
    // explanation does not build a sentence around it.
    expect(screen.getAllByText('Sam')).toHaveLength(1);
    expect(screen.getByText(text.explain)).toBeOnTheScreen();
  });

  it('starts choosing a new guardian only when asked', async () => {
    const { onChoose, onBack } = await setup();
    expect(onChoose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(text.choose));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('offers Try again when the vault could not be read', async () => {
    const snapshot = jest.fn().mockResolvedValue({ ok: false, reason: 'offline' });
    await setup({ snapshot });
    await fireEvent.press(await screen.findByText(vaultTabCopy.slow.tryAgain));
    expect(snapshot).toHaveBeenCalledTimes(2);
  });
});

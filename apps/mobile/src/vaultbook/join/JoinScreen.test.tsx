import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { JoinScreen } from './JoinScreen';

function setup(over: Partial<VaultsService> = {}, props: { wordsCancelled?: boolean } = {}) {
  const onProceed = jest.fn();
  const onBackUpWords = jest.fn();
  const service = fakeVaultsService(over);
  const ui = (
    <VaultsProvider service={service}>
      <JoinScreen
        onProceed={onProceed}
        onBackUpWords={onBackUpWords}
        onClose={jest.fn()}
        {...props}
      />
    </VaultsProvider>
  );
  return { onProceed, onBackUpWords, ui };
}

describe('JoinScreen', () => {
  it('goes straight on when the guardian words already passed', async () => {
    const { onProceed, ui } = setup({ guardianWordsChecked: () => Promise.resolve(true) });
    await render(ui);
    await fireEvent.press(await screen.findByText('Scan invite'));
    await waitFor(() => {
      expect(onProceed).toHaveBeenCalledWith('scan');
    });
  });

  it('sends the person to the guardian words first, and joins nothing yet', async () => {
    const { onProceed, onBackUpWords, ui } = setup({
      guardianWordsChecked: () => Promise.resolve(false),
    });
    await render(ui);
    await fireEvent.press(await screen.findByText('Enter code instead'));
    await waitFor(() => {
      expect(onBackUpWords).toHaveBeenCalledWith('code');
    });
    expect(onProceed).not.toHaveBeenCalled();
  });

  it('says so when the words step was left without a check', async () => {
    const { ui } = setup({}, { wordsCancelled: true });
    await render(ui);
    expect(await screen.findByTestId('join-cancelled')).toBeOnTheScreen();
  });

  it('shows the limit instead of starting when this phone guards as many as it can', async () => {
    const guarded = Array.from({ length: 8 }, (_, i) =>
      vaultSummary({ id: String(i), role: 'guardian' }),
    );
    const { onProceed, ui } = setup({
      snapshot: () => Promise.resolve({ ok: true, value: snapshotOf({ guarded }) }),
    });
    await render(ui);
    await fireEvent.press(await screen.findByText('Scan invite'));
    expect((await screen.findAllByText(/guarding 8 vaults/)).length).toBeGreaterThan(0);
    expect(onProceed).not.toHaveBeenCalled();
  });
});

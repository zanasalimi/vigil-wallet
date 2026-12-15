import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { JoinScreen } from './JoinScreen';

function setup(over: Partial<VaultsService> = {}) {
  const onProceed = jest.fn();
  const service = fakeVaultsService(over);
  const ui = (
    <VaultsProvider service={service}>
      <JoinScreen onProceed={onProceed} onClose={jest.fn()} />
    </VaultsProvider>
  );
  return { onProceed, ui };
}

describe('JoinScreen', () => {
  it('goes straight on when the guardian words already passed', async () => {
    const words = jest.fn();
    const { onProceed, ui } = setup({
      guardianWordsChecked: () => Promise.resolve(true),
      guardianWords: words,
    });
    await render(ui);
    await fireEvent.press(await screen.findByText('Scan invite'));
    await waitFor(() => {
      expect(onProceed).toHaveBeenCalledWith('scan');
    });
    expect(words).not.toHaveBeenCalled();
  });

  it('opens the words first and goes on once they pass', async () => {
    const { onProceed, ui } = setup({
      guardianWordsChecked: () => Promise.resolve(false),
      guardianWords: () => Promise.resolve('checked'),
    });
    await render(ui);
    await fireEvent.press(await screen.findByText('Enter code instead'));
    await waitFor(() => {
      expect(onProceed).toHaveBeenCalledWith('code');
    });
  });

  it('joins nothing when the words window is cancelled', async () => {
    const { onProceed, ui } = setup({
      guardianWordsChecked: () => Promise.resolve(false),
      guardianWords: () => Promise.resolve('cancelled'),
    });
    await render(ui);
    await fireEvent.press(await screen.findByText('Scan invite'));
    expect(await screen.findByTestId('join-cancelled')).toBeOnTheScreen();
    expect(onProceed).not.toHaveBeenCalled();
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

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { EarlyReleaseStep } from './EarlyReleaseStep';

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

function setup(over: Partial<VaultsService>) {
  const onReleased = jest.fn();
  const ui = (
    <WalletProvider services={testServices()}>
      <VaultsProvider service={fakeVaultsService(over)}>
        <EarlyReleaseStep
          vaultId="aa"
          value={10n ** 18n}
          to={to}
          permission="granted"
          onRequestPermission={jest.fn()}
          renderCamera={() => <Text>camera</Text>}
          readText={() => Promise.resolve('')}
          onShare={jest.fn()}
          nowMs={() => 1_900_000_000_000}
          onReleased={onReleased}
        />
      </VaultsProvider>
    </WalletProvider>
  );
  return { ui, onReleased };
}

describe('EarlyReleaseStep', () => {
  it('shows the request, takes the pasted answer and reports it released', async () => {
    const startEarlyRelease = jest.fn(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      } as const),
    );
    const finishEarlyRelease = jest.fn(() =>
      Promise.resolve({ ok: true, value: undefined } as const),
    );
    const { ui, onReleased } = setup({ startEarlyRelease, finishEarlyRelease });
    await render(ui);
    expect(await screen.findByTestId('early-show')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('early-next'));
    await fireEvent.changeText(screen.getByTestId('early-answer-paste'), 'vgp1:1/1:ANS');
    await fireEvent.press(screen.getByTestId('early-answer-paste-submit'));
    await waitFor(() => {
      expect(onReleased).toHaveBeenCalledTimes(1);
    });
    expect(finishEarlyRelease).toHaveBeenCalledWith(['vgp1:1/1:ANS']);
  });

  it('keeps the request open when the scanned answer is not for it', async () => {
    const startEarlyRelease = jest.fn(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      } as const),
    );
    const finishEarlyRelease = jest.fn(() =>
      Promise.resolve({ ok: false, reason: 'invalid' } as const),
    );
    const { ui } = setup({ startEarlyRelease, finishEarlyRelease });
    await render(ui);
    await fireEvent.press(await screen.findByTestId('early-next'));
    await fireEvent.changeText(screen.getByTestId('early-answer-paste'), 'vgp1:1/1:BAD');
    await fireEvent.press(screen.getByTestId('early-answer-paste-submit'));
    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    expect(screen.getByTestId('early-scan')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
  });

  it('shows why the request could not be made and tries again', async () => {
    const startEarlyRelease = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'offline' })
      .mockResolvedValueOnce({
        ok: true,
        value: { parts: ['vgp1:1/1:REQ'], expiresAt: 2_000_000_000 },
      });
    const { ui } = setup({ startEarlyRelease });
    await render(ui);
    expect(await screen.findByTestId('early-failed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('early-show')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(2);
  });
});

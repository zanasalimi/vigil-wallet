import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { fakeVaultsService, steerableFlow } from '../../../test/fakes/vaultsService';
import { VaultsProvider } from '../context';
import type { PairingInput } from '../service';
import { PairingScreen, type PairingScreenProps } from './PairingScreen';

function setup(over: Partial<PairingScreenProps> = {}) {
  const flow = steerableFlow({
    step: 'invite',
    frame: 0,
    frames: 3,
    qr: 'x',
    secondsLeft: 600,
  });
  const inputs: PairingInput[] = [];
  const service = fakeVaultsService({
    startPairing: (input) => {
      inputs.push(input);
      return flow;
    },
  });
  const onClose = jest.fn();
  const onDone = jest.fn();
  const ui = (
    <VaultsProvider service={service}>
      <PairingScreen
        kind="owner"
        hours={24}
        defaultVaultName="My vault"
        permission="granted"
        onRequestPermission={jest.fn()}
        onOpenSettings={jest.fn()}
        renderCamera={() => null}
        readText={() => Promise.resolve('')}
        onClose={onClose}
        onDone={onDone}
        {...over}
      />
    </VaultsProvider>
  );
  return { flow, inputs, onClose, onDone, ui };
}

describe('PairingScreen', () => {
  it('asks the owner for a name first, then starts the flow with the chosen wait', async () => {
    const { inputs, ui } = setup();
    await render(ui);
    expect(inputs).toEqual([]);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    expect(inputs).toEqual([{ kind: 'owner', ownerName: 'Ana', vaultName: 'My vault', hours: 24 }]);
    expect(screen.getByTestId('pair-invite')).toBeOnTheScreen();
  });

  it('follows the flow to the comparison and answers through it', async () => {
    const { flow, ui } = setup({ kind: 'guardian' });
    await render(ui);
    await act(() => {
      flow.set({ step: 'compare', code: '123456', peerName: 'Ana', own: false, peer: false });
    });
    await fireEvent.press(screen.getByTestId('pair-matches'));
    await fireEvent.press(screen.getByTestId('pair-differ'));
    expect(flow.calls).toEqual(['matches', 'mismatch']);
  });

  it('locked: throws an unfinished pairing away when the screen goes', async () => {
    const { flow, ui } = setup({ kind: 'guardian' });
    const view = await render(ui);
    await view.unmount();
    expect(flow.calls).toContain('cancel');
  });

  it('keeps a finished pairing when the screen goes', async () => {
    const { flow, ui } = setup({ kind: 'guardian' });
    const view = await render(ui);
    await act(() => {
      flow.set({ step: 'done', peerName: 'Ana' });
    });
    await view.unmount();
    expect(flow.calls).not.toContain('cancel');
  });

  it('start again cancels and begins a fresh flow', async () => {
    const { flow, inputs, ui } = setup({ kind: 'guardian' });
    await render(ui);
    await act(() => {
      flow.set({ step: 'stopped', reason: 'lost' });
    });
    await fireEvent.press(screen.getByText('Start again'));
    expect(inputs).toHaveLength(2);
  });

  it('leaving cancels the flow and closes', async () => {
    const { flow, onClose, ui } = setup({ kind: 'guardian' });
    await render(ui);
    await fireEvent.press(screen.getByTestId('pair-close'));
    await fireEvent.press(screen.getByText('Leave'));
    expect(flow.calls).toContain('cancel');
    expect(onClose).toHaveBeenCalled();
  });

  it('replace: asks for the name and starts a replacement of that vault', async () => {
    const { inputs, ui } = setup({ kind: 'replace', vaultId: 'aa' });
    await render(ui);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    expect(inputs).toEqual([{ kind: 'replace', vaultId: 'aa', ownerName: 'Ana' }]);
  });
});

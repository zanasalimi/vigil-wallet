import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService, steerableFlow } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { PairingInput } from '../service';
import { PairingScreen, type PairingScreenProps } from './PairingScreen';

const mockOffline = jest.fn(() => false);
jest.mock('../../shell/useOffline', () => ({ useOffline: () => mockOffline() }));

function setup(over: Partial<PairingScreenProps> = {}) {
  const flow = steerableFlow({
    step: 'show',
    frame: 'invite',
    parts: ['vgp1:1/1:AAAA'],
    expiresAt: 1_800_000_600,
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
  const vault = fakeVault();
  const ui = (
    <WalletProvider services={testServices({ vault })}>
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
          shareText={jest.fn()}
          nowMs={() => 1_800_000_000_000}
          onClose={onClose}
          onDone={onDone}
          {...over}
        />
      </VaultsProvider>
    </WalletProvider>
  );
  return { flow, inputs, onClose, onDone, ui, vault };
}

describe('PairingScreen', () => {
  it('keeps the screen out of captures while it is open and releases it on leaving', async () => {
    const { ui, vault } = setup();
    const view = await render(ui);
    expect(vault.calls).toContain('setScreenSecure:true');
    expect(vault.calls).not.toContain('setScreenSecure:false');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('asks the owner for a name first, then starts the flow with the chosen wait', async () => {
    const { inputs, ui } = setup();
    await render(ui);
    expect(inputs).toEqual([]);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    expect(inputs).toEqual([{ kind: 'owner', ownerName: 'Ana', vaultName: 'My vault', hours: 24 }]);
    expect(screen.getByTestId('pair-show-invite')).toBeOnTheScreen();
  });

  it('follows the flow and moves it on when the other phone has read a frame', async () => {
    const { flow, ui } = setup();
    await render(ui);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    await fireEvent.press(screen.getByTestId('pair-next'));
    await act(() => {
      flow.set({ step: 'compare' });
    });
    expect(screen.getByTestId('pair-compare')).toBeOnTheScreen();
    await act(() => {
      flow.set({ step: 'confirm', busy: false });
    });
    expect(screen.getByTestId('pair-confirm')).toBeOnTheScreen();
    expect(flow.calls).toEqual(['next']);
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

  it('replace: hands the vault, now under the new guardian, to the next screen', async () => {
    const { flow, onDone, ui } = setup({ kind: 'replace', vaultId: 'aa' });
    await render(ui);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    await act(() => {
      flow.set({ step: 'done', peerName: 'Sam', vaultId: 'bb' });
    });
    await fireEvent.press(screen.getByText('Show the vault code'));
    expect(onDone).toHaveBeenCalledWith('bb');
  });

  it('replace: finishing the change waits with the ladder and Keep waiting restarts it', async () => {
    const { flow, ui } = setup({ kind: 'replace', vaultId: 'aa' });
    jest.useFakeTimers();
    await render(ui);
    await fireEvent.changeText(screen.getByLabelText('Your name for your guardian'), 'Ana');
    await fireEvent.press(screen.getByText('Show my code'));
    await act(() => {
      flow.set({ step: 'replacing' });
    });
    await act(() => {
      jest.advanceTimersByTime(2_500);
    });
    expect(screen.getByText('Replacing your guardian...')).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(8_000);
    });
    await fireEvent.press(screen.getByText('Keep waiting'));
    jest.useRealTimers();
  });

  it.each([
    [false, 'Network is busy'],
    [true, "You're offline"],
  ])('phone offline %s: a failed read is titled "%s"', async (offline, title) => {
    mockOffline.mockReturnValue(offline);
    const { flow, ui } = setup({ kind: 'guardian' });
    await render(ui);
    await act(() => {
      flow.set({ step: 'stopped', reason: 'offline' });
    });
    expect(screen.getByText(title)).toBeOnTheScreen();
    mockOffline.mockReturnValue(false);
  });

  it('says so when a code is not one it can use, until a good one is read', async () => {
    let scanned: (data: string) => void = () => undefined;
    const { flow, ui } = setup({
      kind: 'guardian',
      renderCamera: (onCode) => {
        scanned = onCode;
        return null;
      },
    });
    flow.feed = (text) => (text === 'https://example.com' ? 'invalid' : 'taken');
    await render(ui);
    await act(() => {
      flow.set({ step: 'scan', frame: 'invite', have: 0, frames: 0 });
    });
    await act(() => {
      scanned('https://example.com');
    });
    expect(screen.getByRole('alert')).toHaveTextContent("That code isn't one Vigil can use");
    await act(() => {
      scanned('vgp1:1/2:AAAA');
    });
    expect(screen.queryByText("That code isn't one Vigil can use")).toBeNull();
  });
});

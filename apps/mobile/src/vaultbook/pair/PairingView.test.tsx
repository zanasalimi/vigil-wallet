import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Text } from 'react-native';

import type { PairingKind, PairingState } from '../service';
import { PairingView, type PairingViewProps } from './PairingView';

function setup(
  state: PairingState | null,
  over: Partial<PairingViewProps> & { kind?: PairingKind } = {},
) {
  const calls = {
    feed: jest.fn(),
    accept: jest.fn(),
    decline: jest.fn(),
    matches: jest.fn(),
    confirm: jest.fn(),
    mismatch: jest.fn(),
    leave: jest.fn(),
    restart: jest.fn(),
    keep: jest.fn(),
    done: jest.fn(),
    permission: jest.fn(),
    settings: jest.fn(),
  };
  const props: PairingViewProps = {
    kind: 'owner',
    state,
    peerName: 'Sam',
    permission: 'granted',
    onRequestPermission: calls.permission,
    onOpenSettings: calls.settings,
    renderCamera: () => <Text>camera</Text>,
    readText: () => Promise.resolve(''),
    phase: 'idle',
    onFeed: calls.feed,
    onAccept: calls.accept,
    onDecline: calls.decline,
    onMatches: calls.matches,
    onConfirm: calls.confirm,
    onMismatch: calls.mismatch,
    onLeave: calls.leave,
    onRestart: calls.restart,
    onKeepWaiting: calls.keep,
    onDone: calls.done,
    ...over,
  };
  return { calls, ui: <PairingView {...props} /> };
}

const compare = (own: boolean, peer: boolean): PairingState => ({
  step: 'compare',
  code: '481073',
  peerName: 'Sam',
  own,
  peer,
});

describe('PairingView', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('loading: shows the invite being prepared', async () => {
    await render(setup(null).ui);
    expect(screen.getByTestId('pair-loading')).toBeOnTheScreen();
    expect(screen.queryByTestId('pair-progress')).toBeNull();
  });

  it('owner invite: QR, part counter, expiry and step', async () => {
    const state: PairingState = { step: 'invite', frame: 1, frames: 3, qr: 'x', secondsLeft: 125 };
    await render(setup(state).ui);
    expect(screen.getByText('Part 2 of 3')).toBeOnTheScreen();
    expect(screen.getByText('Invite expires in 02:05')).toBeOnTheScreen();
    expect(screen.getByText('Step 2 of 5')).toBeOnTheScreen();
  });

  it('slow: the invite waits with words, then offers Keep waiting and Start again', async () => {
    const state: PairingState = { step: 'invite', frame: 0, frames: 3, qr: 'x', secondsLeft: 500 };
    const { calls, ui } = setup(state, { phase: 'explain' });
    const view = await render(ui);
    expect(screen.getByText('Waiting for Sam to scan...')).toBeOnTheScreen();
    const stuck = setup(state, { phase: 'stuck' });
    await view.rerender(stuck.ui);
    expect(screen.getByText('Still waiting. Make sure both phones are online.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Start again'));
    expect(stuck.calls.restart).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(stuck.calls.keep).toHaveBeenCalled();
    expect(calls.restart).not.toHaveBeenCalled();
  });

  it('compare: shows the code in groups and answers both ways', async () => {
    const { calls, ui } = setup(compare(false, false));
    await render(ui);
    expect(screen.getByTestId('pair-code')).toHaveTextContent('481 073');
    expect(screen.getByText('Sam is checking')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('pair-matches'));
    await fireEvent.press(screen.getByTestId('pair-differ'));
    expect(calls.matches).toHaveBeenCalled();
    expect(calls.mismatch).toHaveBeenCalled();
  });

  it('compare, live: shows the other phone answering and disables No after our answer', async () => {
    await render(setup(compare(true, true)).ui);
    expect(screen.getByText('Sam says they match')).toBeOnTheScreen();
    expect(screen.getByTestId('pair-differ')).toBeDisabled();
    expect(screen.getByText('Waiting for Sam')).toBeOnTheScreen();
  });

  it('confirm: holds to finish', async () => {
    await render(setup({ step: 'confirm' }, { phase: 'explain' }).ui);
    expect(screen.getByTestId('pair-confirm')).toBeOnTheScreen();
    expect(screen.getByText("Connecting to Sam's phone...")).toBeOnTheScreen();
  });

  it('done: owner and guardian each say who is who', async () => {
    const view = await render(setup({ step: 'done', peerName: 'Sam' }).ui);
    expect(screen.getByText('Sam is your guardian')).toBeOnTheScreen();
    await view.rerender(setup({ step: 'done', peerName: 'Ana' }, { kind: 'guardian' }).ui);
    expect(screen.getByText("You're now a guardian of Ana's vault")).toBeOnTheScreen();
  });

  it.each([
    ['mismatch', 'Pairing stopped', /Someone nearby/],
    ['declined', 'Invitation declined', /Nothing was shared/],
    ['lost', 'Lost the other phone', /online and close/],
    ['self-guarding', 'Pairing stopped', /same wallet that owns it/],
    ['peer-full', 'Pairing stopped', /can't guard another vault/],
    ['expired', 'Pairing stopped', /invite expired/],
    ['offline', "You're offline", /Connect to the internet/],
    ['unavailable', 'Pairing stopped', /Nothing was shared/],
  ] as const)('stopped (%s) explains and offers a new start', async (reason, title, body) => {
    const { calls, ui } = setup({ step: 'stopped', reason });
    await render(ui);
    expect(screen.getByText(title)).toBeOnTheScreen();
    expect(screen.getByText(body)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Start again'));
    expect(calls.restart).toHaveBeenCalled();
  });

  it('scan: camera and progress; permission denied shows the permission state with paste', async () => {
    const scan: PairingState = { step: 'scan', frame: 1, frames: 3 };
    const view = await render(setup(scan, { kind: 'guardian' }).ui);
    expect(screen.getByText('camera')).toBeOnTheScreen();
    expect(screen.getByText('Reading part 1 of 3')).toBeOnTheScreen();
    const denied = setup(scan, { kind: 'guardian', permission: 'denied' });
    await view.rerender(denied.ui);
    await fireEvent.press(screen.getByText('Open settings'));
    expect(denied.calls.settings).toHaveBeenCalled();
    expect(screen.getByTestId('pair-paste')).toBeOnTheScreen();
  });

  it('invitation: lists what a guardian can do and answers', async () => {
    const { calls, ui } = setup(
      { step: 'invitation', ownerName: 'Ana', vaultName: "Ana's vault", hours: 48 },
      { kind: 'guardian' },
    );
    await render(ui);
    expect(screen.getByText('Ana wants you as a guardian')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Continue'));
    await fireEvent.press(screen.getByText('Decline'));
    expect(calls.accept).toHaveBeenCalled();
    expect(calls.decline).toHaveBeenCalled();
  });

  it('locked: Back and close ask before leaving a pairing in progress', async () => {
    let press: (() => boolean | null | undefined) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      press = () => handler({} as never);
      return { remove: jest.fn() };
    });
    const { calls, ui } = setup(compare(false, false));
    await render(ui);
    await act(() => {
      press?.();
    });
    expect(screen.getByText('Leave this?')).toBeOnTheScreen();
    expect(calls.leave).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Stay'));
    await fireEvent.press(screen.getByTestId('pair-close'));
    await fireEvent.press(screen.getByText('Leave'));
    expect(calls.leave).toHaveBeenCalled();
  });

  it('closes without asking once the pairing is over', async () => {
    const { calls, ui } = setup({ step: 'done', peerName: 'Sam' });
    await render(ui);
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(calls.leave).toHaveBeenCalled();
  });

  it('scan, code entry: no camera, only the field', async () => {
    const { calls, ui } = setup(
      { step: 'scan', frame: 0, frames: 3 },
      { kind: 'guardian', entry: 'code' },
    );
    await render(ui);
    expect(screen.queryByText('camera')).toBeNull();
    expect(screen.getByText('Enter the invite code')).toBeOnTheScreen();
    expect(calls.feed).not.toHaveBeenCalled();
  });
});

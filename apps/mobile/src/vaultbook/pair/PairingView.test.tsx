import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Text } from 'react-native';

import type { PairingKind, PairingState } from '../service';
import { PairingView, type PairingViewProps } from './PairingView';
import { vaultFlowCopy } from '../../copy/vaultFlows';

function setup(
  state: PairingState | null,
  over: Partial<PairingViewProps> & { kind?: PairingKind } = {},
) {
  const calls = {
    feed: jest.fn(),
    next: jest.fn(),
    share: jest.fn(),
    confirm: jest.fn(),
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
    nowMs: () => 1_800_000_000_000,
    onShare: calls.share,
    onNext: calls.next,
    onConfirm: calls.confirm,
    onLeave: calls.leave,
    onRestart: calls.restart,
    onKeepWaiting: calls.keep,
    onDone: calls.done,
    ...over,
  };
  return { calls, ui: <PairingView {...props} /> };
}

const comparing: PairingState = { step: 'compare' };
const shown = (frame: 'invite' | 'reply' | 'reveal' | 'plan', parts = 3): PairingState => ({
  step: 'show',
  frame,
  parts: Array.from({ length: parts }, (_, at) => `vgp1:${String(at + 1)}/${String(parts)}:AAAA`),
  expiresAt: 1_800_000_125,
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

  it('owner invite: a code past its time is taken down and a new one offered', async () => {
    const { calls, ui } = setup(shown('invite'), { nowMs: () => 1_800_000_126_000 });
    await render(ui);
    expect(screen.queryByTestId('pair-qr')).toBeNull();
    expect(screen.getByText('That invite expired. Create a new one.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Start again'));
    expect(calls.restart).toHaveBeenCalledTimes(1);
  });

  it('owner reply scan: says where the guardian finds the join screen', async () => {
    await render(setup({ step: 'scan', frame: 'reply', have: 0, frames: 0 }).ui);
    expect(
      screen.getByText("They'll find it under Vault → Guarding → Join someone's vault"),
    ).toBeOnTheScreen();
  });

  it('guardian scan: says where the owner finds the code, on the invite only', async () => {
    const at = (frame: 'invite' | 'reveal') =>
      setup({ step: 'scan', frame, have: 0, frames: 0 }, { kind: 'guardian' }).ui;
    const view = await render(at('invite'));
    expect(screen.getByText("They'll find it under Vault → Add a guardian")).toBeOnTheScreen();
    await view.rerender(at('reveal'));
    expect(screen.queryByText(/find it under/)).toBeNull();
  });

  it.each([
    ['guardian', 'reveal', "Enter the owner's next code"],
    ['guardian', 'plan', "Enter the owner's vault code"],
    ['owner', 'reply', "Enter your guardian's reply"],
    ['replace', 'answer', "Enter your guardian's approval"],
  ] as const)('%s code entry, %s: the title names the step', async (kind, frame, title) => {
    await render(setup({ step: 'scan', frame, have: 0, frames: 0 }, { kind, entry: 'code' }).ui);
    expect(screen.getByText(title)).toBeOnTheScreen();
    expect(screen.queryByText('Enter the invite code')).toBeNull();
  });

  it('guardian expired: says it took too long, not that an invite of theirs expired', async () => {
    await render(setup({ step: 'stopped', reason: 'expired' }, { kind: 'guardian' }).ui);
    expect(screen.getByText('That took too long')).toBeOnTheScreen();
    expect(
      screen.getByText("Nothing was shared. You're not guarding their vault."),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/invite expired/)).toBeNull();
  });

  it.each([
    ['owner', 'reply', 'That invite expired. Create a new one.'],
    ['guardian', 'invite', "Nothing was shared. You're not guarding their vault."],
  ] as const)(
    '%s scan past its time: only the expired state is left',
    async (kind, frame, body) => {
      const scan: PairingState = {
        step: 'scan',
        frame,
        have: 0,
        frames: 0,
        expiresAt: 1_800_000_125,
      };
      await render(setup(scan, { kind, nowMs: () => 1_800_000_126_000 }).ui);
      expect(screen.getByText(body)).toBeOnTheScreen();
      expect(screen.queryByText('camera')).toBeNull();
      expect(screen.queryByTestId('pair-paste')).toBeNull();
      expect(screen.queryByTestId('pair-progress')).toBeNull();
    },
  );

  it('counts the expiry down by the second and takes the scanner away at zero', async () => {
    jest.useFakeTimers();
    let nowMs = 1_800_000_124_000;
    const scan: PairingState = {
      step: 'scan',
      frame: 'reply',
      have: 0,
      frames: 0,
      expiresAt: 1_800_000_125,
    };
    await render(setup(scan, { nowMs: () => nowMs }).ui);
    expect(screen.getByText('camera')).toBeOnTheScreen();
    nowMs += 1000;
    await act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('camera')).toBeNull();
    jest.useRealTimers();
  });

  it.each(['owner', 'guardian', 'replace'] as const)(
    '%s: a failed read on a connected phone is a busy network, not an offline one',
    async (kind) => {
      await render(setup({ step: 'stopped', reason: 'offline' }, { kind, connected: true }).ui);
      expect(screen.getByText('The network is busy. Try again in a moment.')).toBeOnTheScreen();
      expect(screen.queryByText("You're offline")).toBeNull();
      expect(screen.queryByText(/Connect to the internet/)).toBeNull();
    },
  );

  it.each(['owner', 'guardian'] as const)(
    '%s: the counter moves on once the invite has been read',
    async (kind) => {
      const view = await render(setup(shown('reply'), { kind }).ui);
      expect(screen.getByText('Step 2 of 5')).toBeOnTheScreen();
      await view.rerender(setup({ step: 'scan', frame: 'reply', have: 0, frames: 0 }, { kind }).ui);
      expect(screen.getByText('Step 2 of 5')).toBeOnTheScreen();
    },
  );

  it('owner invite: the code, its parts, the expiry and the step', async () => {
    const { calls, ui } = setup(shown('invite'));
    await render(ui);
    expect(screen.getByTestId('pair-qr')).toBeOnTheScreen();
    expect(screen.getByText('Part 1 of 3')).toBeOnTheScreen();
    expect(screen.getByTestId('pair-frame-dots')).toHaveAccessibilityValue({
      min: 0,
      max: 3,
      now: 1,
    });
    expect(screen.getByText('Invite expires in 02:05')).toBeOnTheScreen();
    expect(screen.getByText('Step 1 of 5')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('frame-qr-share'));
    expect(calls.share).toHaveBeenCalledWith('vgp1:1/3:AAAA\nvgp1:2/3:AAAA\nvgp1:3/3:AAAA');
    await fireEvent.press(screen.getByTestId('pair-next'));
    expect(calls.next).toHaveBeenCalled();
  });

  it.each([
    ['reply', 'Show your reply', 'Done, next'],
    ['reveal', 'Show the next code', 'Done, next'],
    ['plan', 'Show the vault code', 'Done, next'],
  ] as const)('shows the %s frame with its own title and a way on', async (frame, title, next) => {
    const { calls, ui } = setup(shown(frame), { kind: frame === 'plan' ? 'owner' : 'guardian' });
    await render(ui);
    expect(screen.getByText(title)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(next));
    expect(calls.next).toHaveBeenCalled();
  });

  it('slow: the invite waits with words, then offers Keep waiting and Start again', async () => {
    const state = shown('invite');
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

  it('compare: points to the signer window and never shows the digits', async () => {
    await render(setup(comparing, { phase: 'explain' }).ui);
    expect(screen.getByTestId('pair-compare')).toBeOnTheScreen();
    expect(screen.getByText('Compare the digits')).toBeOnTheScreen();
    expect(screen.getByText('Waiting for your answer in the wallet window')).toBeOnTheScreen();
    expect(screen.queryByTestId('pair-code')).toBeNull();
    expect(screen.queryByText(/\d{3} \d{3}/)).toBeNull();
  });

  it('confirm: holds to finish', async () => {
    const view = await render(setup({ step: 'confirm', busy: false }, { phase: 'explain' }).ui);
    expect(screen.getByTestId('pair-confirm')).toBeOnTheScreen();
    expect(screen.queryByText("Connecting to Sam's phone...")).toBeNull();
    await view.rerender(setup({ step: 'confirm', busy: true }, { phase: 'explain' }).ui);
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
    const scan: PairingState = { step: 'scan', frame: 'invite', have: 1, frames: 3 };
    const view = await render(setup(scan, { kind: 'guardian' }).ui);
    expect(screen.getByText('camera')).toBeOnTheScreen();
    expect(screen.getByText('Reading part 1 of 3')).toBeOnTheScreen();
    expect(screen.getByTestId('pair-scan-dots')).toHaveAccessibilityValue({
      min: 0,
      max: 3,
      now: 1,
    });
    const denied = setup(scan, { kind: 'guardian', permission: 'denied' });
    await view.rerender(denied.ui);
    await fireEvent.press(screen.getByText('Open settings'));
    expect(denied.calls.settings).toHaveBeenCalled();
    expect(screen.getByTestId('pair-paste')).toBeOnTheScreen();
  });

  it.each([
    ['reply', "Scan your guardian's reply"],
    ['reveal', "Scan the owner's next code"],
    ['plan', "Scan the owner's vault code"],
  ] as const)('scan (%s): names what to scan', async (frame, title) => {
    await render(setup({ step: 'scan', frame, have: 0, frames: 0 }, { kind: 'guardian' }).ui);
    expect(screen.getByText(title)).toBeOnTheScreen();
  });

  it('locked: Back and close ask before leaving a pairing in progress', async () => {
    let press: (() => boolean | null | undefined) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      press = () => handler({} as never);
      return { remove: jest.fn() };
    });
    const { calls, ui } = setup(comparing);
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

  it('does not say nothing was shared once the phones are paired', async () => {
    await render(setup(comparing).ui);
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(screen.getByText(vaultFlowCopy.leave.body)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Stay'));

    await render(setup({ step: 'confirm', busy: false }).ui);
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(screen.queryByText(vaultFlowCopy.leave.body)).toBeNull();
    expect(screen.getByText(vaultFlowCopy.leave.pairedBody)).toBeOnTheScreen();
  });

  it('closes without asking once the pairing is over', async () => {
    const { calls, ui } = setup({ step: 'done', peerName: 'Sam' });
    await render(ui);
    await fireEvent.press(screen.getByTestId('pair-close'));
    expect(calls.leave).toHaveBeenCalled();
  });

  it('scan, code entry: no camera, only the field', async () => {
    const { calls, ui } = setup(
      { step: 'scan', frame: 'invite', have: 0, frames: 0 },
      { kind: 'guardian', entry: 'code' },
    );
    await render(ui);
    expect(screen.queryByText('camera')).toBeNull();
    expect(screen.getByText('Enter the invite code')).toBeOnTheScreen();
    expect(calls.feed).not.toHaveBeenCalled();
  });
});

describe('PairingView, replacing a guardian', () => {
  const release: PairingState = {
    step: 'show',
    frame: 'release',
    parts: ['vgp1:1/2:AAAA', 'vgp1:2/2:AAAA'],
    expiresAt: 1_800_000_125,
  };

  it('asks the owner to show the request to the current guardian', async () => {
    const { calls, ui } = setup(release, { kind: 'replace' });
    await render(ui);
    expect(screen.getByText('Replace your guardian')).toBeOnTheScreen();
    expect(screen.getByText('Ask your current guardian')).toBeOnTheScreen();
    expect(screen.getByTestId('pair-qr')).toBeOnTheScreen();
    expect(screen.getByText('Step 4 of 5')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('frame-qr-share'));
    expect(calls.share).toHaveBeenCalledWith('vgp1:1/2:AAAA\nvgp1:2/2:AAAA');
    await fireEvent.press(screen.getByText('They approved'));
    expect(calls.next).toHaveBeenCalled();
  });

  it('waits for the approval with the slow ladder: words at 2 seconds, Keep waiting at 10', async () => {
    const scan: PairingState = { step: 'scan', frame: 'answer', have: 0, frames: 0 };
    const view = await render(setup(scan, { kind: 'replace', phase: 'explain' }).ui);
    expect(screen.getByText("Scan your guardian's approval")).toBeOnTheScreen();
    expect(screen.getByText('Replacing your guardian...')).toBeOnTheScreen();
    const stuck = setup(scan, { kind: 'replace', phase: 'stuck' });
    await view.rerender(stuck.ui);
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(stuck.calls.keep).toHaveBeenCalled();
    expect(screen.queryByText('Start again')).toBeNull();
  });

  it('says in plain words when the last scan was not the approval', async () => {
    const scan: PairingState = {
      step: 'scan',
      frame: 'answer',
      have: 0,
      frames: 0,
      problem: 'invalid',
    };
    await render(setup(scan, { kind: 'replace' }).ui);
    expect(screen.getByRole('alert')).toHaveTextContent("That isn't a Vigil vault code.");
  });

  it('checks, sends and confirms with the same words, and offers Keep waiting when slow', async () => {
    const view = await render(
      setup({ step: 'replacing' }, { kind: 'replace', phase: 'explain' }).ui,
    );
    expect(screen.getByTestId('pair-replacing')).toBeOnTheScreen();
    expect(screen.getByText('Replacing your guardian...')).toBeOnTheScreen();
    const stuck = setup({ step: 'replacing' }, { kind: 'replace', phase: 'stuck' });
    await view.rerender(stuck.ui);
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(stuck.calls.keep).toHaveBeenCalled();
  });

  it('done: names the new guardian and leads to the vault code', async () => {
    const { calls, ui } = setup({ step: 'done', peerName: 'Sam' }, { kind: 'replace' });
    await render(ui);
    expect(screen.getByText('Guardian replaced')).toBeOnTheScreen();
    expect(screen.getByText(/Sam is recorded as your guardian/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Show the vault code'));
    expect(calls.done).toHaveBeenCalled();
  });

  it('stopped, expired: keeps the words about a guardian that never answered', async () => {
    const { calls, ui } = setup({ step: 'stopped', reason: 'expired' }, { kind: 'replace' });
    await render(ui);
    expect(screen.getByText("The current guardian didn't answer")).toBeOnTheScreen();
    expect(screen.getByText(/Only the current guardian can approve this/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(calls.restart).toHaveBeenCalled();
  });

  it.each([
    ['stale', /The vault changed since the request was made/],
    ['reverted', /The network refused the change/],
    ['mismatch', /doesn't match what was set up/],
    ['offline', /Connect to the internet/],
    ['timeout', /took too long/],
  ] as const)('stopped (%s): says nothing changed and offers another try', async (reason, body) => {
    await render(setup({ step: 'stopped', reason }, { kind: 'replace' }).ui);
    expect(screen.getByText('Nothing changed')).toBeOnTheScreen();
    expect(screen.getByText(body)).toBeOnTheScreen();
  });
});

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { BackHandler, Text } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { confirmHold } from '../../../test/fakes/hold';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import type { Outcome } from '../types';
import { EarlyReleaseFlow } from './EarlyReleaseFlow';

const to = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const startMs = 1_900_000_000_000;
const expiresAt = startMs / 1000 + 240;
const parts = ['vgp1:1/2:REQ1', 'vgp1:2/2:REQ2'];

type Start = VaultsService['startEarlyRelease'];
type Finish = VaultsService['finishEarlyRelease'];

const started: Start = () => Promise.resolve({ ok: true, value: { parts, expiresAt } });
const released: Finish = () => Promise.resolve({ ok: true, value: undefined });

function setup(
  over: Partial<VaultsService> = {},
  wrap?: (service: VaultsService) => VaultsService,
) {
  const calls = { copy: jest.fn(), done: jest.fn(), back: jest.fn(), lock: jest.fn() };
  const clock = { now: startMs };
  const base = fakeVaultsService({
    startEarlyRelease: started,
    finishEarlyRelease: released,
    ...over,
  });
  const service = wrap === undefined ? base : wrap(base);
  const ui = (
    <WalletProvider services={testServices()}>
      <VaultsProvider service={service}>
        <EarlyReleaseFlow
          vaultId="aa"
          value={2n * 10n ** 18n}
          to={to}
          guardianName="Sam"
          walletName="Main"
          symbol="ETH"
          decimals={18}
          hours={48}
          permission="granted"
          onRequestPermission={jest.fn()}
          renderCamera={() => <Text>camera</Text>}
          readText={() => Promise.resolve('')}
          onCopy={calls.copy}
          nowMs={() => clock.now}
          onDone={calls.done}
          onBack={calls.back}
          onLockBack={calls.lock}
        />
      </VaultsProvider>
    </WalletProvider>
  );
  return { ui, calls, clock };
}

async function toCode(over: Partial<VaultsService> = {}) {
  const made = setup(over);
  await render(made.ui);
  await confirmHold('early-hold');
  await screen.findByTestId('early-code');
  return made;
}

async function answerWith(text = 'vgp1:1/1:ANS') {
  await fireEvent.press(screen.getByTestId('early-scan'));
  await fireEvent.changeText(screen.getByTestId('early-answer-paste'), text);
  await fireEvent.press(screen.getByTestId('early-answer-paste-submit'));
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('EarlyReleaseFlow intro', () => {
  it('says what happens, who has to approve and what to check first', async () => {
    await render(setup().ui);
    expect(screen.getByText('Release now with Sam')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'Skip the 48-hour wait. You sign first, then Sam approves on their phone. Your vault needs both of you, so nothing leaves early without Sam.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('You sign on this phone')).toBeOnTheScreen();
    expect(screen.getByText('Sam approves on their phone')).toBeOnTheScreen();
    expect(screen.getByText('2.0000 ETH arrives in Main')).toBeOnTheScreen();
    expect(screen.getByText('Ask Sam yourself')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Hold to sign and ask Sam/ })).toBeEnabled();
  });

  it('signs nothing and reads nothing until the hold completes', async () => {
    const startEarlyRelease = jest.fn(started);
    await render(setup({ startEarlyRelease }).ui);
    expect(startEarlyRelease).not.toHaveBeenCalled();
  });

  it('signing: the hold shows it is working while the sheet is open', async () => {
    const pending = new Promise<never>(() => undefined);
    await render(setup({ startEarlyRelease: () => pending }).ui);
    await confirmHold('early-hold');
    expect(screen.getByText('Waiting for your signature...')).toBeOnTheScreen();
    expect(screen.queryByTestId('early-code')).toBeNull();
  });

  it('error: says why it could not start and lets the hold be tried again', async () => {
    const startEarlyRelease = jest
      .fn<ReturnType<Start>, Parameters<Start>>()
      .mockResolvedValueOnce({ ok: false, reason: 'rejected' })
      .mockImplementationOnce(started);
    await render(setup({ startEarlyRelease }).ui);
    await confirmHold('early-hold');
    expect(await screen.findByTestId('early-problem')).toHaveTextContent(
      'That was cancelled. Nothing was shared.',
    );
    await act(() => {
      jest.advanceTimersByTime(2_000);
    });
    await confirmHold('early-hold');
    expect(await screen.findByTestId('early-code')).toBeOnTheScreen();
    expect(startEarlyRelease).toHaveBeenCalledTimes(2);
  });

  it('asks the service to sign exactly the amount and wallet that were reviewed', async () => {
    const startEarlyRelease = jest.fn(started);
    await render(setup({ startEarlyRelease }).ui);
    await confirmHold('early-hold');
    expect(startEarlyRelease).toHaveBeenCalledWith('aa', 2n * 10n ** 18n, to);
  });
});

describe('EarlyReleaseFlow waiting', () => {
  it('shows the code, where to scan it, the time left and the wait', async () => {
    await toCode();
    expect(screen.getByText('Show this to Sam')).toBeOnTheScreen();
    expect(
      screen.getByText(
        "On Sam's phone: Vault → Guarding → Main's vault → Scan to release. Sam sees the amount and where it goes before approving.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('early-qr')).toBeOnTheScreen();
    expect(screen.getByTestId('early-caption')).toHaveTextContent('Expires in 04:00');
    expect(screen.getByText('Waiting for Sam to approve')).toBeOnTheScreen();
    expect(screen.getByText('Nothing leaves until Sam approves')).toBeOnTheScreen();
    expect(
      screen.getByText(
        "If Sam doesn't approve, nothing happens. You can still start the normal 48-hour wait.",
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/approved/)).toBeNull();
  });

  it('counts down on its own', async () => {
    const { clock } = await toCode();
    clock.now += 61_000;
    await act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId('early-caption')).toHaveTextContent('Expires in 02:59');
  });

  it('copies the code as the frames the guardian reads, and keeps New code off while it lives', async () => {
    const { calls } = await toCode();
    await fireEvent.press(screen.getByText('Copy code'));
    expect(calls.copy).toHaveBeenCalledWith(parts.join('\n'));
    expect(screen.getByRole('button', { name: 'New code' })).toBeDisabled();
  });

  it('hides the code from the share sheet: only Copy code exposes it', async () => {
    await toCode();
    expect(screen.queryByTestId('frame-qr-share')).toBeNull();
  });
});

describe('EarlyReleaseFlow answer', () => {
  it('takes the answer, never says approved while the chain is still being read, then says it', async () => {
    let settle: (outcome: Outcome<void>) => void = () => undefined;
    const finishEarlyRelease = jest.fn<ReturnType<Finish>, Parameters<Finish>>(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const { calls } = await toCode({ finishEarlyRelease });
    await answerWith();
    expect(finishEarlyRelease).toHaveBeenCalledWith(['vgp1:1/1:ANS']);
    expect(screen.getByTestId('early-checking')).toBeOnTheScreen();
    expect(screen.queryByText('Sam approved')).toBeNull();
    expect(screen.queryByTestId('early-done')).toBeNull();
    await act(() => {
      settle({ ok: true, value: undefined });
    });
    expect(await screen.findByTestId('early-done')).toBeOnTheScreen();
    expect(screen.getByText('Sam approved')).toBeOnTheScreen();
    expect(screen.getByText('Released to Main')).toBeOnTheScreen();
    expect(
      screen.getByText("2.0000 ETH is in Main. Sam approved it, so it didn't wait 48 hours."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('early-done-button'));
    expect(calls.done).toHaveBeenCalledTimes(1);
  });

  it('keeps the request open when the scan is not the answer', async () => {
    const startEarlyRelease = jest.fn(started);
    const finishEarlyRelease = jest.fn<ReturnType<Finish>, Parameters<Finish>>(() =>
      Promise.resolve({ ok: false, reason: 'invalid' }),
    );
    await toCode({ startEarlyRelease, finishEarlyRelease });
    await answerWith('vgp1:1/1:BAD');
    expect(await screen.findByTestId('early-answer-problem')).toBeOnTheScreen();
    expect(screen.getByTestId('early-answer-page').props['keyboardShouldPersistTaps']).toBe(
      'handled',
    );
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('early-back-to-code'));
    expect(screen.getByTestId('early-code')).toBeOnTheScreen();
  });

  it('fail closed: a release the chain has not shown is not called done and is not offered again', async () => {
    const startEarlyRelease = jest.fn(started);
    await toCode({
      startEarlyRelease,
      finishEarlyRelease: () => Promise.resolve({ ok: false, reason: 'unconfirmed' }),
    });
    await answerWith();
    expect(await screen.findByTestId('early-fail')).toBeOnTheScreen();
    expect(screen.getByText("The release isn't confirmed yet", { exact: false })).toBeOnTheScreen();
    expect(screen.queryByText('Sam approved')).toBeNull();
    expect(screen.queryByTestId('early-done')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
  });

  it('error: a refused release says nothing left and signs a fresh one only on Try again', async () => {
    const startEarlyRelease = jest.fn(started);
    await toCode({
      startEarlyRelease,
      finishEarlyRelease: () => Promise.resolve({ ok: false, reason: 'reverted' }),
    });
    await answerWith();
    expect(await screen.findByText("The release didn't go through")).toBeOnTheScreen();
    expect(
      screen.getByText(
        'Nothing left the vault. You can try again, or start the normal 48-hour wait.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('early-caption')).toHaveTextContent('Code no longer works');
    expect(screen.getByText('Not released')).toBeOnTheScreen();
    expect(screen.queryByText('Sam approved')).toBeNull();
    expect(startEarlyRelease).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Try again'));
    expect(screen.getByTestId('early-intro')).toBeOnTheScreen();
  });
});

describe('EarlyReleaseFlow leaving mid-send', () => {
  function captureBack() {
    const handlers: (() => boolean | null | undefined)[] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(() => handler({} as never));
      return { remove: jest.fn() };
    });
    return handlers;
  }

  it('blocks hardware back and the swipe while the answer is being checked, then frees them', async () => {
    const handlers = captureBack();
    let settle: (outcome: Outcome<void>) => void = () => undefined;
    const { calls } = await toCode({
      finishEarlyRelease: () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    });
    expect(calls.lock).not.toHaveBeenCalledWith(true);
    await answerWith();
    expect(calls.lock).toHaveBeenLastCalledWith(true);
    expect(handlers.at(-1)?.()).toBe(true);
    expect(screen.queryByTestId('nav-back')).toBeNull();
    await act(() => {
      settle({ ok: false, reason: 'unconfirmed' });
    });
    await screen.findByTestId('early-fail');
    expect(calls.lock).toHaveBeenLastCalledWith(false);
  });

  it('blocks leaving while the signature is being made', async () => {
    const handlers = captureBack();
    const { ui, calls } = setup({ startEarlyRelease: () => new Promise<never>(() => undefined) });
    await render(ui);
    await confirmHold('early-hold');
    expect(handlers.at(-1)?.()).toBe(true);
    expect(calls.lock).toHaveBeenLastCalledWith(true);
  });
});

describe('EarlyReleaseFlow expiry', () => {
  it('says the code expired when the window ends and offers a new one', async () => {
    const startEarlyRelease = jest.fn(started);
    const { clock } = await toCode({ startEarlyRelease });
    clock.now = expiresAt * 1000;
    await act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId('early-caption')).toHaveTextContent('This code expired');
    expect(screen.getByText("Sam didn't approve in time")).toBeOnTheScreen();
    expect(screen.getByText('Nothing left the vault')).toBeOnTheScreen();
    expect(screen.queryByTestId('early-scan')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'New code' }));
    await waitFor(() => {
      expect(startEarlyRelease).toHaveBeenCalledTimes(2);
    });
  });

  it('cannot take an answer once the window has ended', async () => {
    const finishEarlyRelease = jest.fn(released);
    const { clock } = await toCode({ finishEarlyRelease });
    await fireEvent.press(screen.getByTestId('early-scan'));
    clock.now = expiresAt * 1000;
    await act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(screen.getByText('This code expired')).toBeOnTheScreen();
    expect(screen.queryByTestId('early-answer-paste')).toBeNull();
    expect(finishEarlyRelease).not.toHaveBeenCalled();
  });

  it('shows the expired page when the service says the request is over', async () => {
    await toCode({
      finishEarlyRelease: () => Promise.resolve({ ok: false, reason: 'expired' }),
    });
    await answerWith();
    expect(await screen.findByText("Sam didn't approve in time")).toBeOnTheScreen();
    expect(screen.queryByText('Sam approved')).toBeNull();
  });
});

describe('EarlyReleaseFlow duress parity', () => {
  // A vault this phone does not hold fails the same way a real one does when the signer says no;
  // either way the screen makes the same calls in the same order.
  function recording(log: string[]) {
    return (base: VaultsService): VaultsService =>
      new Proxy(base, {
        get(target, key, receiver) {
          const member: unknown = Reflect.get(target, key, receiver);
          if (typeof member !== 'function') return member;
          return (...args: unknown[]) => {
            if (typeof key === 'string') log.push(key);
            return Reflect.apply(member, target, args) as unknown;
          };
        },
      });
  }

  async function run(over: Partial<VaultsService>) {
    const log: string[] = [];
    await render(setup(over, recording(log)).ui);
    await confirmHold('early-hold');
    await waitFor(() => {
      expect(log).toContain('startEarlyRelease');
    });
    return log.filter((name) => name !== 'subscribe');
  }

  it('makes the same service calls whether the vault is held or not', async () => {
    const held = await run({ startEarlyRelease: started });
    const notHeld = await run({
      startEarlyRelease: () => Promise.resolve({ ok: false, reason: 'not-paired' }),
    });
    expect(notHeld).toEqual(held);
    expect(held).toEqual(['startEarlyRelease']);
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { QueueCard } from './QueueCard';
import { dayTime, tickCount, unlockClock } from './UnlockCountdown';

const eth = 10n ** 18n;
const entry = (readyAt: number) => ({
  nonce: 4n,
  value: 2n * eth,
  to: `0x${'ab'.repeat(20)}`,
  readyAt,
});

async function setup(readyAt: number, now = 100_000) {
  const onRelease = jest.fn();
  await render(
    <QueueCard
      entry={entry(readyAt)}
      symbol="ETH"
      decimals={18}
      networkName="Base Sepolia"
      delayHours={48}
      now={now}
      onRelease={onRelease}
    />,
  );
  return { onRelease };
}

describe('unlockClock', () => {
  it('writes hours, minutes and seconds, padded', () => {
    expect(unlockClock(31 * 3600 + 40 * 60 + 5)).toBe('31h 40m 05s');
    expect(unlockClock(59)).toBe('00h 00m 59s');
  });
});

describe('dayTime', () => {
  it('names the weekday and the 24-hour time', () => {
    expect(dayTime(0)).toMatch(/^(Wed|Thu) \d{2}:\d{2}$/);
  });
});

describe('QueueCard', () => {
  it('shows the amount, route, queued pill and the unlock clock', async () => {
    await setup(100_000 + 31 * 3600 + 40 * 60 + 56);
    expect(screen.getByText('Withdraw 2 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Vault to your wallet · Base Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Queued')).toBeOnTheScreen();
    expect(screen.getByText('Unlocks in')).toBeOnTheScreen();
    expect(screen.getByLabelText('31h 40m 56s')).toBeOnTheScreen();
    expect(screen.getByText(/^Queued \w{3} \d{2}:\d{2}$/)).toBeOnTheScreen();
  });

  it('counts the seconds down once a second between the screen refreshes', async () => {
    jest.useFakeTimers();
    try {
      await setup(100_000 + 3600 + 56);
      expect(screen.getByLabelText('01h 00m 56s')).toBeOnTheScreen();
      await act(() => {
        jest.advanceTimersByTime(6000);
      });
      expect(screen.getByLabelText('01h 00m 50s')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('draws 48 ticks, the elapsed share filled', async () => {
    await setup(100_000 + 24 * 3600);
    expect(screen.getAllByTestId(/^queue-tick-/)).toHaveLength(tickCount);
    expect(screen.getAllByTestId('queue-tick-done')).toHaveLength(24);
    expect(screen.getAllByTestId('queue-tick-now')).toHaveLength(1);
  });

  it('offers Release only when due', async () => {
    const waiting = await setup(100_000 + 60);
    expect(screen.queryByText('Release')).toBeNull();
    expect(waiting.onRelease).not.toHaveBeenCalled();
  });

  it('releases a due withdrawal', async () => {
    const { onRelease } = await setup(99_000);
    await fireEvent.press(screen.getByText('Release'));
    expect(onRelease).toHaveBeenCalledWith(4n);
  });
});

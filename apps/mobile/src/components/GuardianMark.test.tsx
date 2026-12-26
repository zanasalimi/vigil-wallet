import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { copy } from '../copy/copy';
import { GuardianMark } from './GuardianMark';
import { blinkEveryMs, closedMs, guardianMoods } from './guardian';
import * as reduced from './useReducedMotion';

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('GuardianMark', () => {
  it('is an image named after its mood', async () => {
    for (const mood of guardianMoods) {
      await render(<GuardianMark mood={mood} testID={`mark-${mood}`} />);
      expect(screen.getByTestId(`mark-${mood}`)).toHaveProp(
        'accessibilityLabel',
        copy.guardian[mood],
      );
    }
    await render(<GuardianMark label="Checking your transfer" />);
    expect(screen.getByLabelText('Checking your transfer')).toBeOnTheScreen();
  });

  it('hides from screen readers when text beside it says the same thing', async () => {
    await render(<GuardianMark decorative />);
    expect(screen.queryByLabelText(copy.guardian.idle)).toBeNull();
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
  });

  it('says what a tap does when told', async () => {
    await render(<GuardianMark onPress={jest.fn()} pressHint="Makes the guardian smile" />);
    expect(screen.getByRole('button')).toHaveProp('accessibilityHint', 'Makes the guardian smile');
  });

  it('is a button when it can be tapped', async () => {
    const onPress = jest.fn();
    await render(<GuardianMark onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: copy.guardian.idle }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  const closeTimers = (spy: jest.SpyInstance): number =>
    spy.mock.calls.filter((call: unknown[]) => Number(call[1]) === closedMs).length;

  it('shuts the eyes when the scripted blink is signalled', async () => {
    jest.useFakeTimers();
    const spy = jest.spyOn(globalThis, 'setTimeout');
    await render(<GuardianMark blinkSignal={1} />);
    expect(closeTimers(spy)).toBe(1);
  });

  it('keeps the eyes open without a signal, and under reduced motion', async () => {
    jest.useFakeTimers();
    const spy = jest.spyOn(globalThis, 'setTimeout');
    const view = await render(<GuardianMark blinkSignal={0} />);
    expect(closeTimers(spy)).toBe(0);
    await view.unmount();
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    await render(<GuardianMark blinkSignal={3} />);
    expect(closeTimers(spy)).toBe(0);
  });

  // Blinks are the only timers this long, so counting them tells loops from other work.
  const blinkTimers = (spy: jest.SpyInstance): number =>
    spy.mock.calls.filter((call: unknown[]) => Number(call[1]) >= blinkEveryMs.min).length;

  it('blinks on a timer and stops when unmounted', async () => {
    jest.useFakeTimers();
    const spy = jest.spyOn(globalThis, 'setTimeout');
    const view = await render(<GuardianMark />);
    expect(blinkTimers(spy)).toBe(1);
    await view.unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20_000);
    });
    expect(blinkTimers(spy)).toBe(1);
  });

  it('keeps one blink loop across mood changes, so a shut lid is never left shut', async () => {
    jest.useFakeTimers();
    const spy = jest.spyOn(globalThis, 'setTimeout');
    const view = await render(<GuardianMark mood="idle" />);
    expect(blinkTimers(spy)).toBe(1);
    await view.rerender(<GuardianMark mood="warn" />);
    await view.rerender(<GuardianMark mood="idle" />);
    expect(blinkTimers(spy)).toBe(1);
  });

  it('shows the mood and schedules no blinks when reduce motion is on', async () => {
    jest.useFakeTimers();
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    const spy = jest.spyOn(globalThis, 'setTimeout');
    await render(<GuardianMark mood="happy" />);
    expect(blinkTimers(spy)).toBe(0);
    expect(screen.getByLabelText(copy.guardian.happy)).toBeOnTheScreen();
  });

  it('does not blink while resting', async () => {
    jest.useFakeTimers();
    const spy = jest.spyOn(globalThis, 'setTimeout');
    await render(<GuardianMark mood="sleep" />);
    expect(blinkTimers(spy)).toBe(0);
  });
});

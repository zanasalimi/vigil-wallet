import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from '../components/haptics';
import * as reduced from '../components/useReducedMotion';
import { Splash, splashTimeline } from './Splash';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 50, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const advance = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

describe('Splash', () => {
  it('shows the mark and the wordmark, hidden from screen readers', async () => {
    await render(<Splash ready destination="lock" onReveal={jest.fn()} onDone={jest.fn()} />);
    expect(screen.getByTestId('splash', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
    expect(screen.getByText('Vigil', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('blinks, then rises and reveals the lock, then hands over, in the kit order', async () => {
    const onReveal = jest.fn();
    const onDone = jest.fn();
    await render(<Splash ready destination="lock" onReveal={onReveal} onDone={onDone} />);
    await advance(splashTimeline.riseAt - 1);
    expect(onReveal).not.toHaveBeenCalled();
    await advance(1);
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    await advance(splashTimeline.riseSettle);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('gives a soft tap as the mark rises', async () => {
    await render(<Splash ready destination="lock" onReveal={jest.fn()} onDone={jest.fn()} />);
    await advance(splashTimeline.riseAt);
    expect(haptic).toHaveBeenCalledWith('hold-tick');
  });

  it('waits for the next screen and then rises, never sooner than the kit says', async () => {
    const onReveal = jest.fn();
    const onDone = jest.fn();
    const { rerender } = await render(
      <Splash ready={false} destination="lock" onReveal={onReveal} onDone={onDone} />,
    );
    await advance(3000);
    expect(onReveal).not.toHaveBeenCalled();
    await rerender(<Splash ready destination="lock" onReveal={onReveal} onDone={onDone} />);
    await advance(0);
    expect(onReveal).toHaveBeenCalledTimes(1);
    await advance(splashTimeline.riseSettle);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('only fades out when the next screen is not the lock', async () => {
    const onReveal = jest.fn();
    const onDone = jest.fn();
    await render(<Splash ready destination="other" onReveal={onReveal} onDone={onDone} />);
    expect(onReveal).toHaveBeenCalledTimes(1);
    await advance(splashTimeline.reducedFade);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('is interrupted by a touch and ends only once', async () => {
    const onReveal = jest.fn();
    const onDone = jest.fn();
    await render(<Splash ready destination="lock" onReveal={onReveal} onDone={onDone} />);
    await fireEvent.press(screen.getByTestId('splash', { includeHiddenElements: true }));
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    await advance(2000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('with reduced motion shows the lock at once and fades the mark in without a rise', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    const onReveal = jest.fn();
    const onDone = jest.fn();
    await render(<Splash ready destination="lock" onReveal={onReveal} onDone={onDone} />);
    expect(onReveal).toHaveBeenCalledTimes(1);
    await advance(splashTimeline.reducedFade);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

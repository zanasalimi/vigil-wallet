import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  Dimensions,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
  View,
} from 'react-native';

import type { KeyboardAvoidingViewProps, KeyboardEvent } from 'react-native';
import { theme } from '../theme';
import { minTouchTarget } from './metrics';
import { Sheet, sheetDetents } from './Sheet';
import { mockBackButton } from '../../test/backButton';
import * as reduced from './useReducedMotion';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const windowHeight = Dimensions.get('window').height;
const noop = () => undefined;

afterEach(() => {
  jest.restoreAllMocks();
  Platform.OS = 'ios';
});

function Basic({ onDismiss = noop }: { onDismiss?: () => void }) {
  return (
    <Sheet visible title="Speed up" onDismiss={onDismiss} actions={<Text>Confirm speed up</Text>}>
      <Text>Gas options</Text>
    </Sheet>
  );
}

describe('Sheet content', () => {
  it('shows the title, content and pinned actions', async () => {
    await render(<Basic />);
    expect(screen.getByText('Speed up')).toBeOnTheScreen();
    expect(screen.getByText('Gas options')).toBeOnTheScreen();
    expect(screen.getByText('Confirm speed up')).toBeOnTheScreen();
  });

  it('renders nothing while closed', async () => {
    await render(
      <Sheet visible={false} title="Speed up" onDismiss={noop}>
        <Text>Gas options</Text>
      </Sheet>,
    );
    expect(screen.queryByText('Gas options')).toBeNull();
  });

  it('removes its content after it is closed', async () => {
    jest.useFakeTimers();
    const { rerender } = await render(<Basic />);
    await rerender(
      <Sheet visible={false} title="Speed up" onDismiss={noop}>
        <Text>Gas options</Text>
      </Sheet>,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByText('Gas options')).toBeNull();
    jest.useRealTimers();
  });

  it('marks the title as a header', async () => {
    await render(<Basic />);
    expect(screen.getByRole('header', { name: 'Speed up' })).toBeOnTheScreen();
  });

  it('draws no header row when the content leads with its own title', async () => {
    await render(
      <Sheet visible bare title="Network not supported" onDismiss={noop}>
        <Text>Its own heading</Text>
      </Sheet>,
    );
    expect(screen.getByText('Its own heading')).toBeOnTheScreen();
    expect(screen.queryByRole('header')).toBeNull();
    expect(screen.queryByTestId('sheet-close')).toBeNull();
  });

  it('shows the content of the current step', async () => {
    const { rerender } = await render(
      <Sheet visible title="Send" onDismiss={noop} step={0}>
        <Text>Step one</Text>
      </Sheet>,
    );
    expect(screen.getByText('Step one')).toBeOnTheScreen();
    await rerender(
      <Sheet visible title="Send" onDismiss={noop} step={1}>
        <Text>Step two</Text>
      </Sheet>,
    );
    expect(screen.getByText('Step two')).toBeOnTheScreen();
  });
});

describe('Sheet shape and detents', () => {
  it('has a 36 radius at the top only on iOS', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet')).toHaveStyle({
      borderTopLeftRadius: theme.radius.plate,
      borderTopRightRadius: theme.radius.plate,
      backgroundColor: theme.color.background.sheet,
    });
  });

  it('has a 28 radius at the top only on Android', async () => {
    Platform.OS = 'android';
    await render(<Basic />);
    expect(screen.getByTestId('sheet')).toHaveStyle({
      borderTopLeftRadius: theme.radius.xl,
      borderTopRightRadius: theme.radius.xl,
    });
  });

  it('draws a 38 by 5 grabber on iOS', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet-handle-bar', { includeHiddenElements: true })).toHaveStyle({
      width: 38,
      height: 5,
      backgroundColor: theme.color.background['surface-4'],
    });
  });

  it('draws a smaller 32 by 4 grabber on Android', async () => {
    Platform.OS = 'android';
    await render(<Basic />);
    expect(screen.getByTestId('sheet-handle-bar', { includeHiddenElements: true })).toHaveStyle({
      width: 32,
      height: 4,
    });
  });

  it('keeps the grabber out of the screen reader, which has the Close button instead', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet-handle', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });

  it('centres the title between a spacer and a small close button', async () => {
    await render(<Basic />);
    expect(screen.getByText('Speed up')).toHaveStyle({ textAlign: 'center' });
    expect(screen.getByTestId('sheet-close')).toHaveStyle({ width: 36, height: 36 });
  });

  it('has no close button while a decision is pending', async () => {
    await render(
      <Sheet visible title="Hold to sign" onDismiss={noop} mustDecide>
        <Text>Body</Text>
      </Sheet>,
    );
    expect(screen.queryByTestId('sheet-close')).toBeNull();
  });

  it.each(sheetDetents)('%s detent renders', async (detent) => {
    await render(
      <Sheet visible title="T" onDismiss={noop} detent={detent}>
        <Text>Body</Text>
      </Sheet>,
    );
    expect(screen.getByText('Body')).toBeOnTheScreen();
  });

  it('content detent lets the sheet size itself', async () => {
    await render(<Basic />);
    const style = StyleSheet.flatten(
      screen.getByTestId('sheet').props['style'] as StyleProp<ViewStyle>,
    );
    expect(style?.height).toBeUndefined();
  });

  it('medium covers half the window', async () => {
    await render(
      <Sheet visible title="T" onDismiss={noop} detent="medium">
        <Text>Body</Text>
      </Sheet>,
    );
    expect(screen.getByTestId('sheet')).toHaveStyle({
      height: windowHeight * 0.5,
    });
  });

  it('large leaves the top safe area and a gap clear', async () => {
    await render(
      <Sheet visible title="T" onDismiss={noop} detent="large">
        <Text>Body</Text>
      </Sheet>,
    );
    expect(screen.getByTestId('sheet')).toHaveStyle({
      height: windowHeight - 47 - theme.space['2'],
    });
  });

  describe('with the keyboard up', () => {
    const keyboardHeight = 300;
    const listeners = new Map<string, (event: KeyboardEvent) => void>();
    beforeEach(() => {
      listeners.clear();
      jest.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
        listeners.set(name, listener);
        return { remove: () => listeners.delete(name) };
      });
    });
    const show = () =>
      act(() => {
        listeners.get('keyboardWillShow')?.({
          endCoordinates: { height: keyboardHeight },
        } as KeyboardEvent);
      });

    it('keeps the top of a large sheet where it rests and lets only its room shrink', async () => {
      await render(
        <Sheet visible title="T" onDismiss={noop} detent="large">
          <Text>Body</Text>
        </Sheet>,
      );
      const top = { paddingTop: 47 + theme.space['2'] };
      expect(screen.getByTestId('sheet-keyboard-avoider')).toHaveStyle(top);
      await show();
      expect(screen.getByTestId('sheet-keyboard-avoider')).toHaveStyle(top);
      // The height stays the resting one; the room left above the keyboard is what caps it.
      expect(screen.getByTestId('sheet')).toHaveStyle({
        height: windowHeight - 47 - theme.space['2'],
        maxHeight: '100%',
      });
    });

    it('does not work out its own cap from the keyboard height', async () => {
      await render(<Basic />);
      await show();
      expect(screen.getByTestId('sheet')).toHaveStyle({ maxHeight: '100%' });
    });

    it('returns to the full height when the keyboard goes down', async () => {
      await render(
        <Sheet visible title="T" onDismiss={noop} detent="large">
          <Text>Body</Text>
        </Sheet>,
      );
      await show();
      await act(() => {
        listeners.get('keyboardWillHide')?.({} as KeyboardEvent);
      });
      expect(screen.getByTestId('sheet')).toHaveStyle({
        height: windowHeight - 47 - theme.space['2'],
      });
    });
  });

  it('pins actions 40 above the screen edge, or 8 above the inset', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet-actions')).toHaveStyle({
      paddingBottom: 34 + theme.space['2'],
    });
  });

  it('keeps a sheet without actions 8 above the bottom inset', async () => {
    await render(
      <Sheet visible title="Add a vault" onDismiss={noop}>
        <Text>Create a vault</Text>
      </Sheet>,
    );
    expect(screen.getByTestId('sheet')).toHaveStyle({ paddingBottom: 34 + theme.space['2'] });
  });
});

describe('Sheet dismissal', () => {
  it('dismisses from the scrim', async () => {
    const onDismiss = jest.fn();
    await render(<Basic onDismiss={onDismiss} />);
    await fireEvent.press(screen.getByTestId('sheet-scrim', { includeHiddenElements: true }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismisses from the close button, a non-gesture way to close', async () => {
    const onDismiss = jest.fn();
    await render(<Basic onDismiss={onDismiss} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('dismisses on Android back and the iOS escape gesture', async () => {
    const pressBack = mockBackButton();
    const onDismiss = jest.fn();
    await render(<Basic onDismiss={onDismiss} />);
    pressBack();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByTestId('sheet'), 'accessibilityEscape');
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('traps screen reader focus inside the sheet', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet')).toHaveProp('accessibilityViewIsModal', true);
  });

  it('works under reduce motion', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    await render(<Basic />);
    expect(screen.getByText('Gas options')).toBeOnTheScreen();
  });
});

describe('Sheet accessibility', () => {
  it.each(sheetDetents)(
    '%s detent scrolls its body so large type is never clipped',
    async (detent) => {
      await render(
        <Sheet visible title="T" onDismiss={noop} detent={detent} actions={<Text>Go</Text>}>
          <Text>Body</Text>
        </Sheet>,
      );
      expect(screen.getByTestId('sheet-scroll')).toBeOnTheScreen();
      expect(screen.getByTestId('sheet-actions')).toBeOnTheScreen();
      expect(screen.getByTestId('sheet-scroll')).not.toContainElement(
        screen.getByTestId('sheet-actions'),
      );
    },
  );

  it.each(['ios', 'android'] as const)(
    'lifts the sheet above the keyboard with padding on %s, which cannot feed back into its own size',
    async (os) => {
      jest.replaceProperty(Platform, 'OS', os);
      const behaviors: unknown[] = [];
      function Recorder(props: KeyboardAvoidingViewProps) {
        behaviors.push(props.behavior);
        return <View testID={props.testID}>{props.children}</View>;
      }
      // The same module object the sheet reads its components from.
      const native = jest.requireActual<typeof import('react-native')>('react-native');
      const avoider = jest
        .spyOn(native, 'KeyboardAvoidingView', 'get')
        .mockReturnValue(Recorder as unknown as typeof native.KeyboardAvoidingView);
      await render(<Basic />);
      expect(screen.getByTestId('sheet-keyboard-avoider')).toBeOnTheScreen();
      expect(new Set(behaviors)).toEqual(new Set(['padding']));
      avoider.mockRestore();
    },
  );

  it('moves screen reader focus to the title when it opens', async () => {
    jest.useFakeTimers();
    const focus = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => undefined);
    await render(<Basic />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    jest.useRealTimers();
  });

  it('moves focus to the new title when a step inside the open sheet changes it', async () => {
    jest.useFakeTimers();
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation();
    focus.mockClear();
    const { rerender } = await render(
      <Sheet visible title="First" onDismiss={noop}>
        <Text>One</Text>
      </Sheet>,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    const afterOpen = focus.mock.calls.length;
    await rerender(
      <Sheet visible title="Second" onDismiss={noop}>
        <Text>Two</Text>
      </Sheet>,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(focus.mock.calls.length).toBe(afterOpen + 1);
    jest.useRealTimers();
  });

  it('gives the close button a full touch target', async () => {
    await render(<Basic />);
    const slop = Math.ceil((minTouchTarget() - 36) / 2);
    expect(screen.getByTestId('sheet-close')).toHaveProp('hitSlop', {
      top: slop,
      bottom: slop,
      left: slop,
      right: slop,
    });
  });
});

describe('Sheet kit and spec parity', () => {
  it('has the grabber on both platforms', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet-handle', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('sets its title in title-3, 18 points', async () => {
    await render(<Basic />);
    expect(screen.getByText('Speed up')).toHaveStyle({
      fontSize: theme.typography['title-3'].fontSize,
    });
  });

  it('is at most 480 wide and centred', async () => {
    await render(<Basic />);
    expect(screen.getByTestId('sheet')).toHaveStyle({ width: 480, alignSelf: 'center' });
  });

  it('ignores a scrim tap while a decision is pending', async () => {
    const onDismiss = jest.fn();
    await render(
      <Sheet visible title="Hold to sign" onDismiss={onDismiss} mustDecide>
        <Text>Body</Text>
      </Sheet>,
    );
    await fireEvent.press(screen.getByTestId('sheet-scrim', { includeHiddenElements: true }));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('still closes on Android back while a decision is pending', async () => {
    const pressBack = mockBackButton();
    const onDismiss = jest.fn();
    await render(
      <Sheet visible title="Hold to sign" onDismiss={onDismiss} mustDecide>
        <Text>Body</Text>
      </Sheet>,
    );
    pressBack();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('hands the system Back to onBack when a step has one, and keeps dismissing otherwise', async () => {
    const pressBack = mockBackButton();
    const onDismiss = jest.fn();
    const onBack = jest.fn();
    await render(
      <Sheet visible title="Add" onDismiss={onDismiss} onBack={onBack}>
        <Text>Body</Text>
      </Sheet>,
    );
    pressBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('announces itself to screen readers when it opens', async () => {
    const spy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    await render(<Basic />);
    expect(spy).toHaveBeenCalledWith('Sheet, Speed up');
  });
});

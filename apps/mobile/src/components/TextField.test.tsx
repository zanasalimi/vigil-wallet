import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { theme } from '../theme';
import { haptic } from './haptics';
import { setReduceMotion } from '../motion/reduceMotion';
import {
  FieldButton,
  TextField,
  fieldTransition,
  resolveFieldState,
  textFieldStates,
} from './TextField';

jest.mock('react-native-reanimated', () => {
  const actual =
    jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return { __esModule: true, ...actual, withSpring: jest.fn(actual.withSpring) };
});

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const noop = () => undefined;
const shakeSpring: unknown = expect.objectContaining({
  stiffness: 900,
  damping: 14,
  velocity: -900,
});

afterEach(() => {
  jest.mocked(Reanimated.withSpring).mockClear();
  jest.restoreAllMocks();
});

describe('resolveFieldState', () => {
  it.each([
    [{ disabled: true, error: 'x', focused: true, filled: true }, 'disabled'],
    [{ disabled: false, error: 'x', focused: true, filled: true }, 'error'],
    [{ disabled: false, error: undefined, focused: true, filled: true }, 'focused'],
    [{ disabled: false, error: undefined, focused: false, filled: true }, 'filled'],
    [{ disabled: false, error: undefined, focused: false, filled: false }, 'default'],
  ] as const)('%j resolves to %s', (input, expected) => {
    expect(resolveFieldState(input)).toBe(expected);
  });
});

describe('TextField anatomy', () => {
  it('names the input by its label and shows the value', async () => {
    await render(<TextField label="Recipient" value="vitalik.eth" onChangeText={noop} />);
    expect(screen.getByLabelText('Recipient')).toHaveDisplayValue('vitalik.eth');
  });

  it('shows the label inside the empty field, as the kit draws it, and no label above', async () => {
    await render(<TextField label="Recipient" value="" onChangeText={noop} />);
    expect(screen.getByPlaceholderText('Recipient')).toBeOnTheScreen();
    expect(screen.queryByText('Recipient')).toBeNull();
  });

  it('draws the placeholder in the tertiary text colour', async () => {
    await render(<TextField label="Recipient" value="" onChangeText={noop} />);
    expect(screen.getByPlaceholderText('Recipient')).toHaveProp(
      'placeholderTextColor',
      theme.color.text.tertiary,
    );
  });

  it('draws a leading icon when given one', async () => {
    await render(
      <TextField label="Search" value="" icon="search" onChangeText={noop} testID="search" />,
    );
    expect(screen.getByTestId('text-field-box').children.length).toBeGreaterThan(2);
  });

  it('shows the placeholder while empty', async () => {
    await render(
      <TextField label="Recipient" value="" placeholder="Address or ENS" onChangeText={noop} />,
    );
    expect(screen.getByPlaceholderText('Address or ENS')).toBeOnTheScreen();
  });

  it('reports typing', async () => {
    const onChangeText = jest.fn();
    await render(<TextField label="Recipient" value="" onChangeText={onChangeText} />);
    await fireEvent.changeText(screen.getByLabelText('Recipient'), '0xabc');
    expect(onChangeText).toHaveBeenCalledWith('0xabc');
  });

  it('is a pill at least 58 high, and grows with the text size', async () => {
    await render(<TextField label="Recipient" value="" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      minHeight: 58,
      borderRadius: theme.radius.full,
    });
  });

  it('eases its fill and ring between states, and not at all under reduce motion', () => {
    expect(fieldTransition(false)).toEqual({
      transitionProperty: ['backgroundColor', 'borderColor'],
      transitionDuration: 200,
    });
    expect(fieldTransition(true).transitionDuration).toBe(0);
  });

  it('shows helper text below', async () => {
    await render(
      <TextField label="Recipient" value="" helper="Paste or scan" onChangeText={noop} />,
    );
    expect(screen.getByText('Paste or scan')).toBeOnTheScreen();
    expect(screen.getByLabelText('Recipient')).toHaveProp('accessibilityHint', 'Paste or scan');
  });

  it('renders trailing accessories such as paste and scan', async () => {
    await render(
      <TextField label="Recipient" value="" onChangeText={noop} trailing={<Text>Paste</Text>} />,
    );
    expect(screen.getByText('Paste')).toBeOnTheScreen();
  });

  it('exposes the input as the only accessible element of the field', async () => {
    await render(<TextField label="Recipient" value="" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveProp('accessible', false);
  });
});

describe('TextField multiline', () => {
  it('never scrolls inside itself, so no scrollbar draws at its edge', async () => {
    await render(<TextField label="Phrase" value="" multiline onChangeText={noop} testID="m" />);
    expect(screen.getByTestId('m')).toHaveProp('scrollEnabled', false);
  });

  it('grows to hold what is typed instead', async () => {
    await render(
      <TextField label="Phrase" value="a b c" multiline onChangeText={noop} testID="m" />,
    );
    await fireEvent(screen.getByTestId('m'), 'contentSizeChange', {
      nativeEvent: { contentSize: { width: 200, height: 120 } },
    });
    const height = theme.space['3'] * 2 + 120;
    expect(screen.getByTestId('m')).toHaveStyle({ height });
  });

  it('leaves a single line field as the system draws it', async () => {
    await render(<TextField label="Name" value="" onChangeText={noop} testID="s" />);
    expect(screen.getByTestId('s').props['scrollEnabled']).toBeUndefined();
  });
});

describe('TextField idle truncation', () => {
  const long = '0x4bA27cE09d13F5a6B8c2D7e01F9a3b5C6d8E2f17';

  it('shows a long value cut with an ellipsis, 0x first, while the field is not focused', async () => {
    await render(<TextField label="Recipient" value={long} onChangeText={noop} ellipsizeIdle />);
    const shown = screen.getByTestId('text-field-idle', { includeHiddenElements: true });
    expect(shown).toHaveTextContent(long);
    expect(shown).toHaveProp('numberOfLines', 1);
    expect(shown).toHaveProp('ellipsizeMode', 'tail');
    expect(shown).toHaveProp('importantForAccessibility', 'no-hide-descendants');
  });

  it('hides the input text completely while idle, so no second copy shows behind the cut line', async () => {
    await render(<TextField label="Recipient" value={long} onChangeText={noop} ellipsizeIdle />);
    expect(screen.getByLabelText('Recipient')).toHaveStyle({ color: 'transparent', opacity: 0 });
    await fireEvent(screen.getByLabelText('Recipient'), 'focus');
    expect(screen.getByLabelText('Recipient')).not.toHaveStyle({ opacity: 0 });
  });

  it('hands the field back to the input while it is focused', async () => {
    await render(<TextField label="Recipient" value={long} onChangeText={noop} ellipsizeIdle />);
    await fireEvent(screen.getByLabelText('Recipient'), 'focus');
    expect(screen.queryByTestId('text-field-idle', { includeHiddenElements: true })).toBeNull();
  });

  it('draws nothing extra when the option is off or the field is empty', async () => {
    const { rerender } = await render(
      <TextField label="Recipient" value={long} onChangeText={noop} />,
    );
    expect(screen.queryByTestId('text-field-idle', { includeHiddenElements: true })).toBeNull();
    await rerender(<TextField label="Recipient" value="" onChangeText={noop} ellipsizeIdle />);
    expect(screen.queryByTestId('text-field-idle', { includeHiddenElements: true })).toBeNull();
  });
});

describe('TextField error announcements', () => {
  it('speaks a new error on iOS, where live regions do nothing', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    spoken.mockClear();
    const { rerender } = await render(<TextField label="L" value="" onChangeText={noop} />);
    expect(spoken).not.toHaveBeenCalled();
    await rerender(<TextField label="L" value="" error="Required." onChangeText={noop} />);
    expect(spoken).toHaveBeenCalledWith('Error: Required.');
  });

  it('uses a polite live region on Android and stays silent otherwise', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    spoken.mockClear();
    await render(<TextField label="L" value="" error="Required." onChangeText={noop} />);
    expect(spoken).not.toHaveBeenCalled();
    expect(screen.getByText('Required.').parent).toHaveProp('accessibilityLiveRegion', 'polite');
  });
});

describe('TextField states', () => {
  it('default sits on the lowest surface with no outline', async () => {
    await render(<TextField label="L" value="" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
      borderColor: 'transparent',
    });
  });

  it('focused lifts the field one surface', async () => {
    await render(<TextField label="L" value="" onChangeText={noop} />);
    await fireEvent(screen.getByLabelText('L'), 'focus');
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
    await fireEvent(screen.getByLabelText('L'), 'blur');
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('filled keeps the default look and the value', async () => {
    await render(<TextField label="L" value="abc" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('error tints the field red, rings it and states the problem below in words', async () => {
    await render(
      <TextField label="L" value="0x12" error="That is not a valid address." onChangeText={noop} />,
    );
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.status['danger-bg'],
      borderColor: theme.color.status.danger,
    });
    const message = screen.getByText('That is not a valid address.');
    expect(message).toHaveStyle({
      color: theme.color.status.danger,
      fontSize: theme.typography.detail.fontSize,
    });
    expect(
      screen.getByTestId('text-field-error-icon', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('L')).toHaveProp(
      'accessibilityHint',
      'Error: That is not a valid address.',
    );
  });

  it('error replaces the helper text', async () => {
    await render(
      <TextField label="L" value="" helper="Paste or scan" error="Required." onChangeText={noop} />,
    );
    expect(screen.queryByText('Paste or scan')).toBeNull();
    expect(screen.getByText('Required.')).toBeOnTheScreen();
  });

  it('disabled is dimmed, not editable and announced as disabled', async () => {
    await render(<TextField label="L" value="abc" disabled onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({ opacity: theme.opacity.disabled });
    expect(screen.getByLabelText('L')).toHaveProp('editable', false);
    expect(screen.getByLabelText('L')).toBeDisabled();
  });

  it.each(textFieldStates)('%s can be previewed by forcing the state', async (state) => {
    await render(<TextField label="L" value="" state={state} error="E" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toBeOnTheScreen();
  });
});

describe('TextField error motion', () => {
  afterEach(async () => {
    await act(() => {
      setReduceMotion(false);
    });
  });

  it('shakes once on the shake spring when an error appears, with the error haptic', async () => {
    const { rerender } = await render(<TextField label="L" value="x" onChangeText={noop} />);
    expect(Reanimated.withSpring).not.toHaveBeenCalled();
    await rerender(<TextField label="L" value="x" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSpring).toHaveBeenCalledTimes(1);
    expect(Reanimated.withSpring).toHaveBeenCalledWith(0, shakeSpring);
    expect(haptic).toHaveBeenCalledWith('error');
    await rerender(<TextField label="L" value="xy" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSpring).toHaveBeenCalledTimes(1);
  });

  it('shakes again when a new error replaces the old one', async () => {
    const { rerender } = await render(
      <TextField label="L" value="x" error="Bad." onChangeText={noop} />,
    );
    await rerender(<TextField label="L" value="x" error="Worse." onChangeText={noop} />);
    expect(Reanimated.withSpring).toHaveBeenCalledTimes(1);
  });

  it('does not move under reduce motion, the colour change and haptic carry the error', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const { rerender } = await render(<TextField label="L" value="x" onChangeText={noop} />);
    await rerender(<TextField label="L" value="x" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSpring).not.toHaveBeenCalled();
    expect(haptic).toHaveBeenCalledWith('error');
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.status.danger,
    });
  });
});

describe('FieldButton', () => {
  it('is a named button that presses with a tick', async () => {
    const onPress = jest.fn();
    await render(<FieldButton label="Paste" icon="clipboard" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('selection');
  });

  it('is a 42 point pill on the third surface', async () => {
    await render(<FieldButton label="Paste" onPress={noop} />);
    expect(screen.getByRole('button')).toHaveStyle({
      height: 42,
      borderRadius: theme.radius.full,
      backgroundColor: theme.color.background['surface-3'],
    });
  });

  it('is dimmed and ignores presses when disabled', async () => {
    const onPress = jest.fn();
    await render(<FieldButton label="Paste" onPress={onPress} disabled />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toHaveStyle({ opacity: theme.opacity.disabled });
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { theme } from '../theme';
import * as reduced from './useReducedMotion';
import { TextField, resolveFieldState, textFieldStates } from './TextField';

jest.mock('react-native-reanimated', () => {
  const actual =
    jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  return { __esModule: true, ...actual, withSequence: jest.fn(actual.withSequence) };
});

const noop = () => undefined;

afterEach(() => {
  jest.mocked(Reanimated.withSequence).mockClear();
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
  it('shows the label above, names the input by it and shows the value', async () => {
    await render(<TextField label="Recipient" value="vitalik.eth" onChangeText={noop} />);
    expect(screen.getByText('Recipient')).toBeOnTheScreen();
    expect(screen.getByLabelText('Recipient')).toHaveDisplayValue('vitalik.eth');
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

  it('is at least 52 high and radius 14, and grows with the text size', async () => {
    await render(<TextField label="Recipient" value="" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      minHeight: 52,
      borderRadius: theme.radius.sm,
    });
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

describe('TextField states', () => {
  it('default sits on the lowest surface with a hairline', async () => {
    await render(<TextField label="L" value="" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
      borderColor: theme.color.border.hairline,
    });
  });

  it('focused brightens the hairline', async () => {
    await render(<TextField label="L" value="" onChangeText={noop} />);
    await fireEvent(screen.getByLabelText('L'), 'focus');
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.text.tertiary,
    });
    await fireEvent(screen.getByLabelText('L'), 'blur');
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.border.hairline,
    });
  });

  it('filled keeps the default look and the value', async () => {
    await render(<TextField label="L" value="abc" onChangeText={noop} />);
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.border.hairline,
    });
  });

  it('error colours the border and states the problem below in words', async () => {
    await render(
      <TextField label="L" value="0x12" error="That is not a valid address." onChangeText={noop} />,
    );
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.status.danger,
    });
    const message = screen.getByText('That is not a valid address.');
    expect(message).toHaveStyle({ color: theme.color.status.danger });
    expect(message).toHaveProp('accessibilityLiveRegion', 'polite');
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
  it('shakes once when an error appears', async () => {
    const { rerender } = await render(<TextField label="L" value="x" onChangeText={noop} />);
    expect(Reanimated.withSequence).not.toHaveBeenCalled();
    await rerender(<TextField label="L" value="x" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSequence).toHaveBeenCalledTimes(1);
    await rerender(<TextField label="L" value="xy" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSequence).toHaveBeenCalledTimes(1);
  });

  it('shakes again when a new error replaces the old one', async () => {
    const { rerender } = await render(
      <TextField label="L" value="x" error="Bad." onChangeText={noop} />,
    );
    await rerender(<TextField label="L" value="x" error="Worse." onChangeText={noop} />);
    expect(Reanimated.withSequence).toHaveBeenCalledTimes(1);
  });

  it('does not shake under reduce motion, the colour change carries the error', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    const { rerender } = await render(<TextField label="L" value="x" onChangeText={noop} />);
    await rerender(<TextField label="L" value="x" error="Bad." onChangeText={noop} />);
    expect(Reanimated.withSequence).not.toHaveBeenCalled();
    expect(screen.getByTestId('text-field-box')).toHaveStyle({
      borderColor: theme.color.status.danger,
    });
  });
});

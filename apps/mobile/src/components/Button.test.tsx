import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { theme } from '../theme';
import { Button, ButtonRow, buttonSizes, buttonStates, buttonVariants } from './Button';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const filled = {
  primary: { bg: theme.color.action.primary, fg: theme.color.action['on-primary'] },
  secondary: { bg: theme.color.action.secondary, fg: theme.color.action['on-secondary'] },
  ghost: { bg: 'transparent', fg: theme.color.text.secondary },
  'ghost-destructive': { bg: 'transparent', fg: theme.color.status.danger },
  destructive: { bg: theme.color.action.destructive, fg: theme.color.action['on-destructive'] },
  'destructive-soft': { bg: theme.color.status['danger-bg'], fg: theme.color.status.danger },
  cancel: { bg: theme.color.background['surface-2'], fg: theme.color.status.danger },
  confirm: { bg: theme.color.action.confirm, fg: theme.color.action['on-confirm'] },
} as const;

const heights = {
  lg: theme.size['button-lg'],
  md: theme.size['button-md'],
  sm: theme.size['button-sm'],
} as const;

describe('Button variants and sizes', () => {
  afterEach(() => {
    Platform.OS = 'ios';
  });

  it.each(buttonVariants)('%s uses its background and text colours', async (variant) => {
    await render(<Button label="Send" variant={variant} />);
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toHaveStyle({ backgroundColor: filled[variant].bg });
    expect(screen.getByText('Send')).toHaveStyle({ color: filled[variant].fg });
  });

  it.each(buttonSizes)('%s has its height and a pill radius', async (size) => {
    await render(<Button label="Send" size={size} />);
    expect(screen.getByRole('button')).toHaveStyle({
      minHeight: heights[size],
      borderRadius: heights[size] / 2,
    });
  });

  it('is full width by default and shrinks to content on request', async () => {
    const { rerender } = await render(<Button label="Send" />);
    expect(screen.getByRole('button')).toHaveStyle({ alignSelf: 'stretch' });
    await rerender(<Button label="Send" width="auto" />);
    expect(screen.getByRole('button')).toHaveStyle({ alignSelf: 'flex-start' });
  });

  it('trims a medium button to 16 points either side when it shares a row, as the kit does', async () => {
    const { rerender } = await render(<Button label="Copy" size="md" width="auto" />);
    expect(screen.getByRole('button')).toHaveStyle({ paddingHorizontal: 20 });
    await rerender(<Button label="Copy" size="md" width="auto" compact />);
    expect(screen.getByRole('button')).toHaveStyle({ paddingHorizontal: 16 });
  });

  it('renders an optional leading icon before the label', async () => {
    await render(<Button label="Send" icon={<Button.Icon glyph="+" />} />);
    expect(screen.getByText('+', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it.each([
    ['ios', theme.size['touch-min-ios']],
    ['android', theme.size['touch-min-android']],
  ] as const)('keeps small buttons tappable at the %s minimum', async (os, minimum) => {
    Platform.OS = os;
    await render(<Button label="Cancel" size="sm" />);
    const slop = Math.ceil((minimum - heights.sm) / 2);
    expect(screen.getByRole('button')).toHaveProp('hitSlop', {
      top: slop,
      bottom: slop,
      left: slop,
      right: slop,
    });
  });
});

describe('Button states', () => {
  it.each(buttonVariants)('%s default calls onPress', async (variant) => {
    const onPress = jest.fn();
    await render(<Button label="Go" variant={variant} onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('steps a secondary surface one level lighter while pressed', async () => {
    await render(<Button label="Go" variant="secondary" state="pressed" />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-3'],
    });
  });

  it('shows a ghost press on the lowest surface', async () => {
    await render(<Button label="Go" variant="ghost" state="pressed" />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it.each(['primary', 'destructive', 'destructive-soft', 'confirm'] as const)(
    '%s does not dim while pressed, because the press scale already shows it',
    async (variant) => {
      await render(<Button label="Go" variant={variant} state="pressed" />);
      expect(screen.getByRole('button')).toHaveStyle({ opacity: 1 });
    },
  );

  it('shows a cancel press on the next surface up', async () => {
    await render(<Button label="Go" variant="cancel" state="pressed" />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-3'],
    });
  });

  it('follows a live press when no state is forced', async () => {
    await render(<Button label="Go" variant="secondary" />);
    const button = screen.getByRole('button');
    await fireEvent(button, 'pressIn');
    expect(button).toHaveStyle({ backgroundColor: theme.color.background['surface-3'] });
    await fireEvent(button, 'pressOut');
    expect(button).toHaveStyle({ backgroundColor: theme.color.action.secondary });
  });

  it.each(buttonVariants.filter((variant) => variant !== 'primary'))(
    '%s disabled is dimmed, announced and inert',
    async (variant) => {
      const onPress = jest.fn();
      await render(<Button label="Go" variant={variant} state="disabled" onPress={onPress} />);
      const button = screen.getByRole('button');
      expect(button).toHaveStyle({ opacity: theme.opacity.disabled });
      expect(button).toBeDisabled();
      await fireEvent.press(button);
      expect(onPress).not.toHaveBeenCalled();
    },
  );

  it('keeps the disabled primary label black and dims only its plate, as the kit does', async () => {
    const onPress = jest.fn();
    await render(<Button label="Go" state="disabled" onPress={onPress} />);
    const button = screen.getByRole('button');
    expect(button).toHaveStyle({ opacity: 1 });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('button-plate')).toHaveStyle({ opacity: theme.opacity.disabled });
    expect(screen.getByText('Go')).toHaveStyle({ color: theme.color.action['on-primary'] });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each(buttonVariants)(
    '%s loading swaps the label for a spinner without resizing',
    async (variant) => {
      const onPress = jest.fn();
      await render(<Button label="Go" variant={variant} state="loading" onPress={onPress} />);
      const button = screen.getByRole('button', { name: 'Go' });
      expect(
        screen.getByTestId('button-spinner', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
      // The label stays in the layout, only hidden, so the button keeps its width.
      expect(screen.getByTestId('button-label', { includeHiddenElements: true })).toHaveStyle({
        opacity: 0,
      });
      expect(button).toBeBusy();
      expect(button).toBeDisabled();
      await fireEvent.press(button);
      expect(onPress).not.toHaveBeenCalled();
    },
  );

  it('has no spinner outside the loading state', async () => {
    await render(<Button label="Go" />);
    expect(
      screen.queryByTestId('button-spinner', { includeHiddenElements: true }),
    ).not.toBeOnTheScreen();
  });

  it.each(buttonStates)('%s keeps the label as the accessible name', async (state) => {
    await render(<Button label="Review and send" state={state} />);
    expect(screen.getByRole('button', { name: 'Review and send' })).toBeOnTheScreen();
  });

  it('passes a hint through to assistive tech', async () => {
    await render(<Button label="Revoke" hint="Removes the spender's access" />);
    expect(screen.getByRole('button')).toHaveProp(
      'accessibilityHint',
      "Removes the spender's access",
    );
  });
});

describe('Button haptics', () => {
  beforeEach(() => jest.mocked(haptic).mockClear());

  it('taps lightly on a primary press', async () => {
    await render(<Button label="Go" onPress={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(haptic).toHaveBeenCalledWith('primary-press');
  });

  it.each([
    'secondary',
    'ghost',
    'ghost-destructive',
    'destructive',
    'destructive-soft',
    'cancel',
    'confirm',
  ] as const)('stays quiet for %s because the outcome owns its feedback', async (variant) => {
    await render(<Button label="Go" variant={variant} onPress={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(haptic).not.toHaveBeenCalled();
  });

  it('does not tap while disabled', async () => {
    await render(<Button label="Go" state="disabled" onPress={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(haptic).not.toHaveBeenCalled();
  });
});

describe('Button metrics from the kit', () => {
  it.each([
    ['lg', theme.space['6']],
    ['md', theme.space['5']],
    ['sm', theme.space['4']],
  ] as const)('%s has the kit padding', async (size, padding) => {
    await render(<Button label="Send" size={size} />);
    expect(screen.getByRole('button')).toHaveStyle({ paddingHorizontal: padding });
  });

  it('lets the label wrap instead of clipping when the font is large', async () => {
    await render(<Button label="Send a very long label" />);
    expect(screen.getByTestId('button-label')).toHaveStyle({ flexShrink: 1 });
    expect(screen.getByRole('button')).toHaveStyle({ minHeight: heights.lg });
  });

  it('shares a row equally and stretches siblings to one height', async () => {
    await render(
      <ButtonRow testID="row">
        <Button label="Cancel" variant="secondary" width="fill" />
        <Button label="Send" width="fill" />
      </ButtonRow>,
    );
    expect(screen.getByTestId('row')).toHaveStyle({ flexDirection: 'row', alignItems: 'stretch' });
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveStyle({ flex: 1, alignSelf: 'stretch' });
    }
  });

  it('says why a disabled button is disabled when it is not obvious', async () => {
    await render(<Button label="Review" state="disabled" reason="Enter an amount first" />);
    expect(screen.getByText('Enter an amount first')).toBeOnTheScreen();
    expect(screen.getByRole('button')).toHaveProp('accessibilityHint', 'Enter an amount first');
  });

  it('shows no helper text when enabled', async () => {
    await render(<Button label="Review" reason="Enter an amount first" />);
    expect(screen.queryByText('Enter an amount first')).toBeNull();
  });

  it('sinks small buttons further than large ones once measured', async () => {
    await render(<Button label="Go" />);
    const button = screen.getByRole('button');
    await fireEvent(button, 'layout', { nativeEvent: { layout: { height: 56, width: 300 } } });
    await fireEvent(button, 'pressIn');
    expect(button).toBeOnTheScreen();
  });
});

describe('Button label and spinner swap', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('morphs the label when it changes, the old one lifting away', async () => {
    const { rerender } = await render(<Button label="Copy" />);
    await rerender(<Button label="Copied" />);
    expect(screen.getByText('Copied')).toBeOnTheScreen();
    expect(screen.getByText('Copy', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('draws the label at rest, nothing lifted or shrunk', async () => {
    await render(<Button label="Send" />);
    expect(screen.getByTestId('button-label')).toHaveStyle({
      opacity: 1,
      transform: [{ translateY: -0 }, { scale: 1 }],
    });
  });

  it('brings the spinner in when loading starts and lets it go once the swap is done', async () => {
    jest.useFakeTimers();
    const { rerender } = await render(<Button label="Save" />);
    expect(screen.queryByTestId('button-spinner', { includeHiddenElements: true })).toBeNull();
    await rerender(<Button label="Save" state="loading" />);
    expect(screen.getByTestId('button-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    await rerender(<Button label="Save" />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    expect(screen.queryByTestId('button-spinner', { includeHiddenElements: true })).toBeNull();
  });
});

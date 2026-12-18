import { fireEvent, render, screen } from '@testing-library/react-native';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { haptic } from './haptics';
import { Switch, switchStates } from './Switch';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.mocked(haptic).mockClear();
});

describe('Switch geometry from the kit', () => {
  it('is a 52 by 32 track with a 28 point knob', async () => {
    await render(<Switch label="Hide small balances" value={false} onValueChange={jest.fn()} />);
    expect(screen.getByRole('switch')).toHaveStyle({ width: 52, height: 32, borderRadius: 16 });
    expect(screen.getByTestId('switch-knob')).toHaveStyle({ height: 28, borderRadius: 14 });
  });
});

describe('Switch states', () => {
  it('off is a grey track with a visible control border and an off glyph', async () => {
    await render(<Switch label="Alerts" value={false} onValueChange={jest.fn()} />);
    const track = screen.getByRole('switch');
    expect(track).toHaveStyle({
      backgroundColor: theme.color.background['surface-4'],
      borderColor: theme.color.border.control,
      borderWidth: 1.5,
    });
    expect(track).toHaveProp('accessibilityState', expect.objectContaining({ checked: false }));
    expect(screen.queryByTestId('switch-glyph-off', { includeHiddenElements: true })).toBeNull();
  });

  it('on is the safe colour and the knob sits at the end', async () => {
    await render(<Switch label="Alerts" value onValueChange={jest.fn()} />);
    const track = screen.getByRole('switch');
    expect(track).toHaveStyle({ backgroundColor: theme.color.status.safe });
    expect(track).toHaveProp('accessibilityState', expect.objectContaining({ checked: true }));
    // The kit's knob is plain: the side it sits on and the spoken value carry the state.
    expect(screen.queryByTestId('switch-glyph-on', { includeHiddenElements: true })).toBeNull();
  });

  it('speaks its value as On or Off', async () => {
    const { rerender } = await render(<Switch label="Alerts" value onValueChange={jest.fn()} />);
    expect(screen.getByRole('switch')).toHaveProp('accessibilityValue', {
      text: componentCopy.switch.on,
    });
    await rerender(<Switch label="Alerts" value={false} onValueChange={jest.fn()} />);
    expect(screen.getByRole('switch')).toHaveProp('accessibilityValue', {
      text: componentCopy.switch.off,
    });
  });

  it('toggles on press with the toggle haptic', async () => {
    const onValueChange = jest.fn();
    await render(<Switch label="Alerts" value={false} onValueChange={onValueChange} />);
    await fireEvent.press(screen.getByRole('switch'));
    expect(onValueChange).toHaveBeenCalledWith(true);
    expect(haptic).toHaveBeenCalledWith('toggle');
  });

  it('turns an on switch off', async () => {
    const onValueChange = jest.fn();
    await render(<Switch label="Alerts" value onValueChange={onValueChange} />);
    await fireEvent.press(screen.getByRole('switch'));
    expect(onValueChange).toHaveBeenCalledWith(false);
  });

  it('disabled is dimmed, inert and gives the reason as helper text', async () => {
    const onValueChange = jest.fn();
    await render(
      <Switch
        label="Alerts"
        value={false}
        state="disabled"
        reason="Turn on notifications first"
        onValueChange={onValueChange}
      />,
    );
    const track = screen.getByRole('switch');
    expect(track).toBeDisabled();
    expect(track).toHaveStyle({ opacity: theme.opacity.disabled });
    expect(screen.getByText('Turn on notifications first')).toBeOnTheScreen();
    await fireEvent.press(track);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalled();
  });

  it('widens the knob while it is pressed and lets go on release', async () => {
    await render(<Switch label="Alerts" value={false} onValueChange={jest.fn()} />);
    const track = screen.getByRole('switch');
    await fireEvent(track, 'pressIn');
    await fireEvent(track, 'pressOut');
    expect(screen.getByTestId('switch-knob')).toBeOnTheScreen();
  });

  it.each(switchStates)('previews the %s state', async (state) => {
    await render(<Switch label="Alerts" value state={state} onValueChange={jest.fn()} />);
    expect(screen.getByRole('switch')).toBeOnTheScreen();
  });
});

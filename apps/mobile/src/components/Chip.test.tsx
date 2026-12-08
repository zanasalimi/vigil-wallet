import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { Chip, chipStates } from './Chip';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('Chip', () => {
  it('shows the selected look and exposes the selected state', async () => {
    await render(<Chip label="Base" selected />);
    const chip = screen.getByRole('button', { name: 'Base' });
    expect(chip).toHaveStyle({ backgroundColor: theme.color.action.primary });
    expect(chip).toBeSelected();
    expect(screen.getByText('Base')).toHaveStyle({ color: theme.color.action['on-primary'] });
  });

  it('shows the unselected look', async () => {
    await render(<Chip label="Base" selected={false} />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
    expect(screen.getByRole('button')).not.toBeSelected();
  });

  it.each(chipStates)('%s state renders', async (state) => {
    await render(<Chip label="All" selected={false} state={state} />);
    expect(screen.getByRole('button')).toBeOnTheScreen();
  });

  it('pressed state lifts the background', async () => {
    await render(<Chip label="All" selected={false} state="pressed" />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-3'],
    });
  });

  it('disabled state dims and ignores presses', async () => {
    const onPress = jest.fn();
    await render(<Chip label="All" selected={false} state="disabled" onPress={onPress} />);
    expect(screen.getByRole('button')).toHaveStyle({ opacity: theme.opacity.disabled });
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('presses with a selection haptic', async () => {
    const onPress = jest.fn();
    await render(<Chip label="All" selected={false} onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('selection');
  });
});

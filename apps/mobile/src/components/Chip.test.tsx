import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { Chip, chipStates } from './Chip';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('Chip', () => {
  it('shows the selected look and exposes the selected state', async () => {
    await render(<Chip label="Base" selected />);
    const chip = screen.getByRole('radio', { name: 'Base' });
    expect(chip).toHaveStyle({ backgroundColor: theme.color.action.primary });
    expect(chip).toBeSelected();
    expect(chip).toBeChecked();
    expect(screen.getByText('Base')).toHaveStyle({ color: theme.color.action['on-primary'] });
  });

  it('shows the unselected look', async () => {
    await render(<Chip label="Base" selected={false} />);
    expect(screen.getByRole('radio')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
    expect(screen.getByRole('radio')).not.toBeSelected();
  });

  it.each(chipStates)('%s state renders', async (state) => {
    await render(<Chip label="All" selected={false} state={state} />);
    expect(screen.getByRole('radio')).toBeOnTheScreen();
  });

  it('is a 38 point pill with 14 points either side of its words', async () => {
    await render(<Chip label="All" selected={false} />);
    expect(screen.getByRole('radio')).toHaveStyle({
      minHeight: 38,
      borderRadius: theme.radius.full,
      paddingHorizontal: 14,
    });
  });

  it('tucks a leading picture in 6 points from the edge', async () => {
    await render(<Chip label="Base" selected={false} leading={<Text>logo</Text>} />);
    expect(screen.getByText('logo')).toBeOnTheScreen();
    expect(screen.getByRole('radio')).toHaveStyle({ paddingLeft: 6 });
  });

  it('pressed state lifts the background', async () => {
    await render(<Chip label="All" selected={false} state="pressed" />);
    expect(screen.getByRole('radio')).toHaveStyle({
      backgroundColor: theme.color.background['surface-3'],
    });
  });

  it('disabled state dims and ignores presses', async () => {
    const onPress = jest.fn();
    await render(<Chip label="All" selected={false} state="disabled" onPress={onPress} />);
    expect(screen.getByRole('radio')).toHaveStyle({ opacity: theme.opacity.disabled });
    await fireEvent.press(screen.getByRole('radio'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('presses with a selection haptic', async () => {
    const onPress = jest.fn();
    await render(<Chip label="All" selected={false} onPress={onPress} />);
    await fireEvent.press(screen.getByRole('radio'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('selection');
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { IconButton } from './IconButton';

describe('IconButton', () => {
  it('has an accessible name and is a 44 point round button', async () => {
    await render(<IconButton icon="scan" label="Scan a code" onPress={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'Scan a code' });
    expect(button).toHaveStyle({ width: 44, height: 44, borderRadius: 22 });
  });

  it('presses', async () => {
    const onPress = jest.fn();
    await render(<IconButton icon="scan" label="Scan" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('disabled dims and ignores presses', async () => {
    const onPress = jest.fn();
    await render(<IconButton icon="scan" label="Scan" onPress={onPress} disabled />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('has a small variant that stays reachable with a bigger touch area', async () => {
    await render(<IconButton icon="close" label="Close" size="sm" onPress={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'Close' });
    expect(button).toHaveStyle({ width: 36, height: 36, borderRadius: 18 });
    expect(button).toHaveProp('hitSlop', { top: 4, bottom: 4, left: 4, right: 4 });
  });

  it('draws a plate by default and none when clear', async () => {
    await render(<IconButton icon="close" label="Close" onPress={jest.fn()} />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
    await render(<IconButton icon="close" label="Clear" tone="clear" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Clear' })).toHaveStyle({
      backgroundColor: 'transparent',
    });
  });
});

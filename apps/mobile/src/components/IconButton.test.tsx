import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { IconButton } from './IconButton';

describe('IconButton', () => {
  it('has an accessible name and a touch target of at least 44 points', async () => {
    await render(<IconButton icon="scan" label="Scan a code" onPress={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'Scan a code' });
    expect(button).toHaveStyle({ width: theme.size['touch-min-ios'] });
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
});

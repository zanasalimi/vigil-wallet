import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { ActionTile, actionTileStates, actionTileVariants } from './ActionTile';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('ActionTile', () => {
  it('primary is white with dark text', async () => {
    await render(<ActionTile label="Send" icon="send" variant="primary" />);
    expect(screen.getByRole('button', { name: 'Send' })).toHaveStyle({
      backgroundColor: theme.color.action.primary,
    });
    expect(screen.getByText('Send')).toHaveStyle({ color: theme.color.action['on-primary'] });
  });

  it('default sits on the secondary surface', async () => {
    await render(<ActionTile label="Receive" icon="receive" />);
    expect(screen.getByRole('button')).toHaveStyle({
      backgroundColor: theme.color.action.secondary,
    });
  });

  it.each(
    actionTileVariants.flatMap((variant) =>
      actionTileStates.map((state) => [variant, state] as const),
    ),
  )('%s %s renders at the tile size', async (variant, state) => {
    await render(<ActionTile label="Send" icon="send" variant={variant} state={state} />);
    expect(screen.getByRole('button')).toHaveStyle({ minHeight: theme.size['action-tile'] });
  });

  it('disabled dims and ignores presses', async () => {
    const onPress = jest.fn();
    await render(<ActionTile label="Send" icon="send" state="disabled" onPress={onPress} />);
    expect(screen.getByRole('button')).toBeDisabled();
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('presses with the primary haptic', async () => {
    const onPress = jest.fn();
    await render(<ActionTile label="Send" icon="send" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('primary-press');
  });
});

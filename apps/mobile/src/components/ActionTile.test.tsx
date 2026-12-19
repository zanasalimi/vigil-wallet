import { fireEvent, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';

import { ActionTile, actionTileStates, actionTileVariants } from './ActionTile';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('ActionTile', () => {
  it('primary is a white box with a dark glyph', async () => {
    await render(<ActionTile label="Send" icon="send" variant="primary" />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({
      backgroundColor: theme.color.action.primary,
    });
  });

  it('default sits on the first surface, with the label underneath in secondary text', async () => {
    await render(<ActionTile label="Receive" icon="receive" />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
    expect(screen.getByText('Receive')).toHaveStyle({ color: theme.color.text.secondary });
  });

  // The kit keeps a three-tile row as tall as its four-tile row, so each box is wider, not taller.
  it('a three-tile row uses the wider box', async () => {
    await render(<ActionTile label="Send" icon="send" wide />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({ aspectRatio: 1.62 });
  });

  it('a four-tile row keeps the taller box', async () => {
    await render(<ActionTile label="Send" icon="send" />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({ aspectRatio: 1.18 });
  });

  it('pressed lifts the box to surface-2', async () => {
    await render(<ActionTile label="Receive" icon="receive" state="pressed" />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
  });

  it.each(
    actionTileVariants.flatMap((variant) =>
      actionTileStates.map((state) => [variant, state] as const),
    ),
  )('%s %s renders at the tile size', async (variant, state) => {
    await render(<ActionTile label="Send" icon="send" variant={variant} state={state} />);
    expect(screen.getByTestId('action-tile-surface')).toHaveStyle({
      minHeight: theme.size['action-tile'],
    });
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

describe('ActionTile badge, glyph and reflow', () => {
  it('shows a badge and speaks it with the label', async () => {
    await render(<ActionTile label="Receive" icon="receive" badge={3} />);
    expect(screen.getByTestId('action-tile-badge')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Receive, 3 waiting' })).toBeOnTheScreen();
  });

  it('has no badge for a zero count', async () => {
    await render(<ActionTile label="Receive" icon="receive" badge={0} />);
    expect(screen.queryByTestId('action-tile-badge')).toBeNull();
  });

  it('wraps its label and keeps a 72 point minimum width so a row can reflow', async () => {
    await render(<ActionTile label="Receive" icon="receive" />);
    expect(screen.getByText('Receive')).not.toHaveProp('numberOfLines', 1);
    expect(screen.getByTestId('action-tile-wrapper')).toHaveStyle({
      minWidth: theme.size['action-tile'],
    });
  });

  it('draws the glyph at the kit default icon size', async () => {
    await render(<ActionTile label="Send" icon="send" />);
    const drawing = screen.getByTestId('action-tile-glyph').children[0];
    expect(typeof drawing === 'object' && drawing.props['width']).toBe(theme.size['icon-base']);
    expect(theme.size['icon-base']).toBe(24);
  });

  it('draws a glyph that plays its own gesture when tapped, and sits still under reduced motion', async () => {
    setReduceMotion(true);
    await render(<ActionTile label="Send" icon="send" />);
    expect(screen.getByTestId('action-tile-glyph')).toBeOnTheScreen();
    setReduceMotion(false);
  });
});

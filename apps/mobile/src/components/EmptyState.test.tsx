import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('shows a title and one line of help', async () => {
    await render(<EmptyState title="Nothing here yet" body="Receive tokens to see them here." />);
    expect(screen.getByText('Nothing here yet')).toBeOnTheScreen();
    expect(screen.getByText('Receive tokens to see them here.')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers its single action', async () => {
    const onAction = jest.fn();
    await render(<EmptyState title="t" body="b" actionLabel="Receive" onAction={onAction} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Receive' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('draws an icon before the action when given one', async () => {
    await render(
      <EmptyState
        title="t"
        body="b"
        actionLabel="Scan a code"
        actionIcon="scan"
        onAction={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Scan a code' })).toBeOnTheScreen();
    expect(
      screen.getByTestId('empty-action-icon', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });

  it('can lead with a primary action instead of the quiet one', async () => {
    await render(
      <EmptyState
        title="t"
        body="b"
        actionLabel="Join"
        actionVariant="primary"
        onAction={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Join' })).toHaveStyle({
      backgroundColor: theme.color.action.primary,
    });
  });

  it('shows the guardian in a calm mood instead of an icon', async () => {
    await render(<EmptyState title="Nothing here yet" body="b" mood="sleep" />);
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('centres its action under the text', async () => {
    await render(<EmptyState title="t" body="b" actionLabel="Receive" onAction={jest.fn()} />);
    const slot = screen.getByRole('button', { name: 'Receive' }).parent;
    // The button aligns itself to the start of the cross axis, so the slot centres along the main one.
    expect(slot).toHaveStyle({ flexDirection: 'row', justifyContent: 'center' });
  });

  it('marks the title as a header and leaves out an empty body', async () => {
    await render(<EmptyState title="Nothing here" body="" />);
    expect(screen.getByRole('header')).toHaveTextContent('Nothing here');
    expect(screen.queryAllByText('')).toHaveLength(0);
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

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
});

import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { PullToRefresh } from './PullToRefresh';

describe('PullToRefresh', () => {
  it('shows the page it wraps and does not refresh by itself', async () => {
    const onRefresh = jest.fn();
    await render(
      <PullToRefresh atTop refreshing={false} onRefresh={onRefresh}>
        <Text>Page</Text>
      </PullToRefresh>,
    );
    expect(screen.getByText('Page')).toBeOnTheScreen();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('keeps the eyes out of the reading order, since the refresh has its own announcement', async () => {
    await render(
      <PullToRefresh atTop refreshing={false} onRefresh={jest.fn()}>
        <Text>Page</Text>
      </PullToRefresh>,
    );
    expect(screen.queryByRole('image')).toBeNull();
    expect(screen.queryByLabelText(/./)).toBeNull();
  });

  it('keeps wrapping the page while a refresh runs and after it ends', async () => {
    const { rerender } = await render(
      <PullToRefresh atTop refreshing onRefresh={jest.fn()}>
        <Text>Page</Text>
      </PullToRefresh>,
    );
    await rerender(
      <PullToRefresh atTop={false} refreshing={false} onRefresh={jest.fn()}>
        <Text>Page</Text>
      </PullToRefresh>,
    );
    expect(screen.getByText('Page')).toBeOnTheScreen();
  });
});

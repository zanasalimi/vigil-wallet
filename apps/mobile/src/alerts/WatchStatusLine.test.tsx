import { render, screen } from '@testing-library/react-native';

import { alertsCopy } from '../copy/alerts';
import { WatchStatusLine } from './WatchStatusLine';

describe('WatchStatusLine', () => {
  it('shows nothing when there is nothing to say', async () => {
    await render(<WatchStatusLine status={null} />);
    expect(screen.queryByTestId('watch-inactive')).toBeNull();
    expect(screen.queryByTestId('watch-active')).toBeNull();
  });

  it('warns in words that alerts for the vault are not active', async () => {
    await render(<WatchStatusLine status={{ kind: 'inactive' }} />);
    expect(screen.getByText("Alerts for this vault aren't active")).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.watch.inactiveBody)).toBeOnTheScreen();
  });

  it.each([
    [0, 'Alerts for this vault are on · renewed today'],
    [1, 'Alerts for this vault are on · renewed yesterday'],
    [12, 'Alerts for this vault are on · renewed 12 days ago'],
    [null, 'Alerts for this vault are on'],
  ])('shows the age of a live registration (%p days)', async (ageDays, text) => {
    await render(<WatchStatusLine status={{ kind: 'active', ageDays }} />);
    expect(screen.getByTestId('watch-active')).toHaveTextContent(text);
  });
});

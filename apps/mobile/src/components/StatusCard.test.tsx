import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { theme } from '../theme';
import { StatusCard, statusCardTones } from './StatusCard';

describe('StatusCard', () => {
  it.each(statusCardTones)('%s reads title and subtitle as one item', async (tone) => {
    await render(
      <StatusCard
        icon="wallet"
        title="Wallet words"
        subtitle="Backed up on 8 Dec"
        tone={tone}
        testID="card"
      />,
    );
    expect(screen.getByLabelText('Wallet words. Backed up on 8 Dec')).toBeOnTheScreen();
    expect(screen.getByText('Wallet words')).toBeOnTheScreen();
    expect(screen.getByText('Backed up on 8 Dec')).toBeOnTheScreen();
  });

  it('rounds its corners with the hero radius', async () => {
    await render(<StatusCard icon="wallet" title="Wallet words" subtitle="Done" testID="card" />);
    const style = StyleSheet.flatten(screen.getByTestId('card').props['style']) as {
      borderRadius: number;
    };
    expect(style.borderRadius).toBe(theme.radius.hero);
  });

  it('tints the warning card and keeps the words', async () => {
    await render(
      <StatusCard
        icon="alert"
        title="Not backed up"
        subtitle="Do it"
        tone="warning"
        testID="card"
      />,
    );
    const style = StyleSheet.flatten(screen.getByTestId('card').props['style']) as {
      backgroundColor: string;
    };
    expect(style.backgroundColor).toBe(theme.color.status['warning-bg']);
    expect(screen.getByText('Not backed up')).toBeOnTheScreen();
  });

  it('turns dots instead of the icon while it waits', async () => {
    await render(<StatusCard icon="timer" title="Waiting" subtitle="Soon" busy />);
    expect(screen.getByTestId('spinner', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});

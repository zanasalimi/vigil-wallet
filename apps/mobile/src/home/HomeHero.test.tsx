import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { theme } from '../theme';
import { homeCopy } from '../copy/home';
import { HomeHero } from './HomeHero';
import type { Hero } from './model';

const handlers = { phase: 'idle', onKeepWaiting: jest.fn(), onTryAgain: jest.fn() } as const;
const pill = <Text>Protected</Text>;

const usd: Hero = {
  kind: 'usd',
  total: '$12,480.32',
  delta: '+$184.20',
  deltaNegative: false,
  percent: '1.50%',
  unpriced: 0,
  priceState: 'fresh',
  priceAgeMs: 0,
};

describe('HomeHero', () => {
  it('shows the change without a sign, since the arrow carries the direction', async () => {
    await render(<HomeHero {...handlers} hero={usd} compact={false} pill={pill} />);
    expect(screen.getByText('$184.20 (1.50%)')).toBeOnTheScreen();
    expect(screen.getByLabelText('Total balance $12,480.32, up 1.50% today')).toBeOnTheScreen();
  });

  it('puts the change and the pill on one row', async () => {
    await render(<HomeHero {...handlers} hero={usd} compact={false} pill={pill} />);
    expect(screen.getByTestId('home-delta')).toBeOnTheScreen();
    expect(screen.getByText('Protected')).toBeOnTheScreen();
  });

  it('on a test network shows the coin balance, the words, the pill and the Test mode label', async () => {
    await render(
      <HomeHero
        {...handlers}
        hero={{ kind: 'native', text: '0.51 ETH', chainName: 'Sepolia' }}
        compact={false}
        pill={pill}
      />,
    );
    expect(screen.getByText(homeCopy.testFunds)).toBeOnTheScreen();
    expect(screen.getByText('Protected')).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.testModeChip)).toBeOnTheScreen();
  });

  it('never lets the pill squeeze the Test mode label, which wraps to its own line instead', async () => {
    await render(
      <HomeHero
        {...handlers}
        hero={{ kind: 'native', text: '0.51 ETH', chainName: 'Sepolia' }}
        compact={false}
        pill={pill}
      />,
    );
    const slot = StyleSheet.flatten(screen.getByTestId('test-mode-slot').props.style as never);
    expect(slot).toMatchObject({ flexShrink: 0 });
    expect(StyleSheet.flatten(screen.getByTestId('home-meta').props.style as never)).toMatchObject({
      flexWrap: 'wrap',
    });
  });

  it('keeps the space between the figures and the unit and sets the unit small', async () => {
    await render(
      <HomeHero
        {...handlers}
        hero={{ kind: 'native', text: '0.012 ETH', chainName: 'Sepolia' }}
        compact={false}
        pill={pill}
      />,
    );
    expect(screen.getAllByLabelText('0.012 ETH').length).toBeGreaterThan(0);
    const unit = screen.getAllByText('E', { includeHiddenElements: true });
    expect(unit.length).toBeGreaterThan(0);
    expect(unit[unit.length - 1]).toHaveStyle({
      fontSize: Math.round(theme.typography['display-lg'].fontSize * 0.62 * 100) / 100,
    });
  });

  it('keeps the balance id the end-to-end flows wait on, in every state', async () => {
    const { rerender } = await render(
      <HomeHero {...handlers} hero={null} compact={false} pill={pill} />,
    );
    expect(screen.getByTestId('home-balance')).toBeOnTheScreen();
    await rerender(<HomeHero {...handlers} hero={usd} compact={false} pill={pill} />);
    expect(screen.getByTestId('home-balance')).toBeOnTheScreen();
  });

  it('flashes when the same wallet gains, but not when another wallet is picked', async () => {
    const props = { ...handlers, compact: false, pill } as const;
    const { rerender } = await render(<HomeHero {...props} hero={usd} walletKey="1" />);
    await rerender(<HomeHero {...props} hero={{ ...usd, total: '$99,000.00' }} walletKey="2" />);
    expect(screen.queryByTestId('odometer-arrow', { includeHiddenElements: true })).toBeNull();
    await rerender(<HomeHero {...props} hero={{ ...usd, total: '$99,500.00' }} walletKey="2" />);
    expect(screen.getByTestId('odometer-arrow', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});

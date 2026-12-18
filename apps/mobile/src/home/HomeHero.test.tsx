import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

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

  it('sets the unit tight against the figures but speaks it with a space', async () => {
    await render(
      <HomeHero
        {...handlers}
        hero={{ kind: 'native', text: '0.51 ETH', chainName: 'Sepolia' }}
        compact={false}
        pill={pill}
      />,
    );
    expect(screen.getByLabelText('0.51 ETH')).toBeOnTheScreen();
    expect(screen.queryByText('0.51 ETH')).toBeNull();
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
    expect(screen.queryByTestId('odometer-arrow')).toBeNull();
    await rerender(<HomeHero {...props} hero={{ ...usd, total: '$99,500.00' }} walletKey="2" />);
    expect(screen.getByTestId('odometer-arrow')).toBeOnTheScreen();
  });
});

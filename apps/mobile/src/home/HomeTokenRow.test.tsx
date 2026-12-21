import { fireEvent, render, screen } from '@testing-library/react-native';

import { homeCopy } from '../copy/home';
import { theme } from '../theme';
import { HomeTokenRow } from './HomeTokenRow';
import type { HomeRow } from './model';

function row(overrides: Partial<HomeRow>): HomeRow {
  return {
    key: 'k',
    chainId: 1,
    chainName: 'Ethereum',
    token: null,
    symbol: 'ETH',
    name: 'Ethereum',
    displayName: 'Ethereum',
    decimals: 18,
    balance: 1n,
    amount: '2.418',
    fiat: '$8,912.40',
    fiatE18: 1n,
    change: { text: '+2.10%', direction: 'up' },
    listed: true,
    hiddenReason: null,
    lookalikeOf: null,
    rawName: 'Ethereum',
    ...overrides,
  };
}

function show(value: HomeRow, priceNote = false) {
  return render(
    <HomeTokenRow row={value} index={0} stagger={false} priceNote={priceNote} onOpen={jest.fn()} />,
  );
}

describe('HomeTokenRow', () => {
  it('puts the amount and symbol under the name and the dollars with the change on the right', async () => {
    await show(row({}));
    expect(screen.getByText('Ethereum')).toBeOnTheScreen();
    expect(screen.getByText('2.418 ETH')).toBeOnTheScreen();
    expect(screen.getByText('$8,912.40')).toBeOnTheScreen();
    expect(screen.getByText('+2.10%')).toHaveStyle({ color: theme.color.status.safe });
  });

  it('colours a fall as danger and a flat day as plain text', async () => {
    await show(row({ change: { text: '\u22121.42%', direction: 'down' } }));
    expect(screen.getByText('\u22121.42%')).toHaveStyle({ color: theme.color.status.danger });
    await screen.unmount();
    await show(row({ change: { text: '0.00%', direction: 'flat' } }));
    expect(screen.getByText('0.00%')).not.toHaveStyle({ color: theme.color.status.safe });
  });

  it('says Test on a test network, where the money is not real', async () => {
    await show(row({ fiat: null, change: null }));
    expect(screen.getByText(homeCopy.testValue)).toBeOnTheScreen();
    // A quiet chip, not a bold value: there is no amount to read.
    expect(screen.getByTestId('row-badge')).toBeOnTheScreen();
  });

  it('says prices are unavailable on mainnet when a row has no price', async () => {
    await show(row({ fiat: null, change: null }), true);
    expect(screen.getByText(homeCopy.pricesUnavailableRow)).toBeOnTheScreen();
  });

  it('names the network to a screen reader after the title', async () => {
    await show(row({ chainName: 'Base', chainId: 8453 }));
    expect(screen.getByTestId('token-k')).toHaveProp(
      'accessibilityLabel',
      expect.stringMatching(/^Ethereum, Base/),
    );
  });

  it('opens the row when pressed', async () => {
    const onOpen = jest.fn();
    const value = row({});
    await render(
      <HomeTokenRow row={value} index={0} stagger={false} priceNote={false} onOpen={onOpen} />,
    );
    await fireEvent.press(screen.getByTestId('token-k'));
    expect(onOpen).toHaveBeenCalledWith(value);
  });
});

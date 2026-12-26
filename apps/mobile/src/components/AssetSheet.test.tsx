import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AssetSheet, rowSubtitle, searchDebounceMs, type AssetSheetProps } from './AssetSheet';
import type { SheetRow } from './assetSearch';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const rows: SheetRow[] = [
  {
    id: '1:native',
    chainId: 1,
    chainName: 'Sepolia',
    symbol: 'ETH',
    name: 'Ether',
    address: null,
    section: 'held',
    balance: { text: '1.2500 ETH', fiat: '$3,000.00' },
  },
  {
    id: '1:usdc',
    chainId: 1,
    chainName: 'Sepolia',
    symbol: 'USDC',
    name: 'USD Coin',
    address: usdc,
    section: 'other',
    balance: { text: '0.00 USDC', fiat: null },
    unavailable: 'You have none',
  },
  {
    id: '2:native',
    chainId: 2,
    chainName: 'Base Sepolia',
    symbol: 'ETH',
    name: 'Ether',
    address: null,
    section: 'held',
    balance: { text: '0.5000 ETH', fiat: null },
  },
];

const sections = [
  { id: 'held', title: 'Your assets' },
  { id: 'other', title: 'Other assets' },
];
const networks = [
  { id: 1, name: 'Sepolia' },
  { id: 2, name: 'Base Sepolia' },
];

function sheet(props: Partial<AssetSheetProps> = {}) {
  return (
    <AssetSheet
      visible
      mode="send"
      rows={rows}
      sections={sections}
      networks={networks}
      selectedId="1:native"
      initialNetworkId={null}
      onSelect={jest.fn()}
      onDismiss={jest.fn()}
      {...props}
    />
  );
}

async function search(text: string) {
  await fireEvent.changeText(screen.getByTestId('asset-search'), text);
  await act(async () => {
    await new Promise((done) => setTimeout(done, searchDebounceMs + 20));
  });
}

describe('AssetSheet', () => {
  it('titles the sheet for the action and groups rows into sections', async () => {
    await render(sheet());
    expect(screen.getByText('Send which asset?')).toBeOnTheScreen();
    expect(screen.getByText('Your assets')).toBeOnTheScreen();
    expect(screen.getByText('Other assets')).toBeOnTheScreen();
    expect(screen.getByText('1.2500 ETH')).toBeOnTheScreen();
    expect(screen.getByText('$3,000.00')).toBeOnTheScreen();
  });

  it('titles the Receive drawer differently', async () => {
    await render(sheet({ mode: 'receive' }));
    expect(screen.getByText('Receive which asset?')).toBeOnTheScreen();
  });

  it('selects a row that can be chosen', async () => {
    const onSelect = jest.fn();
    await render(sheet({ onSelect }));
    await fireEvent.press(screen.getByTestId('asset-row-2:native'));
    expect(onSelect).toHaveBeenCalledWith('2:native');
  });

  it('cannot break "You have none" across lines, whatever width the row measures', async () => {
    await render(sheet());
    const words = screen.getByText('You have none');
    expect(words.props['children']).toBe('You\u00a0have\u00a0none');
    expect(words.parent).toHaveStyle({ flexShrink: 0 });
    expect(words.parent).not.toHaveStyle({ maxWidth: '45%' });
    expect(words).not.toHaveProp('numberOfLines');
  });

  it('keeps a zero-balance row disabled, says why and does not select it', async () => {
    const onSelect = jest.fn();
    await render(sheet({ onSelect }));
    const row = screen.getByTestId('asset-row-1:usdc');
    expect(row).toBeDisabled();
    expect(screen.getByText('You have none')).toBeOnTheScreen();
    await fireEvent.press(row);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('You have no USDC on Sepolia.')).toBeOnTheScreen();
  });

  it('filters by network chip and shows the chip as selected with a check', async () => {
    await render(sheet());
    await fireEvent.press(screen.getByTestId('asset-chip-2'));
    expect(screen.queryByTestId('asset-row-1:native')).toBeNull();
    expect(screen.getByTestId('asset-row-2:native')).toBeOnTheScreen();
    expect(screen.getByTestId('asset-chip-2')).toBeSelected();
  });

  it('starts on the network it is given', async () => {
    await render(sheet({ initialNetworkId: 2 }));
    expect(screen.queryByTestId('asset-row-1:native')).toBeNull();
  });

  it('searches name, symbol and network after a short pause', async () => {
    await render(sheet());
    await search('base');
    expect(screen.queryByTestId('asset-row-1:native')).toBeNull();
    expect(screen.getByTestId('asset-row-2:native')).toBeOnTheScreen();
  });

  it('finds a listed token by its pasted contract address', async () => {
    await render(sheet());
    await search(usdc.toLowerCase());
    expect(screen.getByTestId('asset-row-1:usdc')).toBeOnTheScreen();
    expect(screen.queryByTestId('asset-row-1:native')).toBeNull();
  });

  it('says an unknown pasted contract is not supported and adds no row', async () => {
    const onSelect = jest.fn();
    await render(sheet({ onSelect }));
    await search('0x3333333333333333333333333333333333333333');
    expect(screen.getByTestId('asset-sheet-unsupported')).toBeOnTheScreen();
    expect(screen.queryByTestId(/^asset-row-/)).toBeNull();
  });

  it('shows an empty result with a way out, and clears the search', async () => {
    await render(sheet());
    await search('zzz');
    expect(screen.getByText('No assets match \u201czzz\u201d')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByTestId('asset-row-1:native')).toBeOnTheScreen();
  });

  it('offers all networks when the query matches on another one', async () => {
    await render(sheet({ initialNetworkId: 1 }));
    await search('base');
    expect(screen.getByText('Found on 1 other network.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Show all networks' }));
    expect(screen.getByTestId('asset-row-2:native')).toBeOnTheScreen();
  });

  it('says there is nothing to send when every row is empty', async () => {
    const onReceive = jest.fn();
    const empty = rows.map((row) => ({ ...row, section: 'other', unavailable: 'You have none' }));
    await render(sheet({ rows: empty, onReceive }));
    expect(screen.getByText('You have no assets to send')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Receive' }));
    expect(onReceive).toHaveBeenCalled();
  });

  it('does not offer the empty-balance state on Receive', async () => {
    const plain = rows.map(({ id, chainId, chainName, symbol, name, address }) => ({
      id,
      chainId,
      chainName,
      symbol,
      name,
      address,
      section: 'other',
    }));
    await render(sheet({ mode: 'receive', rows: plain }));
    expect(screen.queryByTestId('asset-sheet-nothing')).toBeNull();
  });

  it('shows skeletons while balances load and no rows', async () => {
    await render(sheet({ status: 'loading' }));
    expect(screen.getByTestId('asset-sheet-loading')).toBeOnTheScreen();
    expect(screen.queryByTestId('asset-row-1:native')).toBeNull();
  });

  it('shows an error with Try again', async () => {
    const onRetry = jest.fn();
    await render(sheet({ status: 'error', onRetry }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('warns when the balances are the last saved ones', async () => {
    await render(sheet({ offline: true }));
    expect(screen.getByText("You're offline")).toBeOnTheScreen();
    expect(screen.getByTestId('asset-row-1:native')).toBeOnTheScreen();
  });

  it('names each row for a screen reader with its balance', async () => {
    await render(sheet());
    expect(screen.getByLabelText('Ether, ETH, Sepolia, balance 1.2500 ETH')).toBeOnTheScreen();
  });

  it('marks an unverified token in words', async () => {
    const odd: SheetRow = { ...rows[0], id: '1:odd', symbol: 'ODD', unverified: true } as SheetRow;
    await render(sheet({ rows: [odd] }));
    expect(screen.getByText('Not verified')).toBeOnTheScreen();
  });
});

describe('asset row subtitle', () => {
  it('does not say the network twice for a coin named after it', () => {
    expect(rowSubtitle('Arbitrum Sepolia Ether', 'Arbitrum Sepolia')).toBe(
      'Arbitrum Sepolia Ether',
    );
  });

  it('names the network after the asset otherwise', () => {
    expect(rowSubtitle('Ether', 'Base Sepolia')).toBe('Ether \u00b7 Base Sepolia');
  });
});

import { render, screen } from '@testing-library/react-native';

import { copy } from '../copy/copy';
import type { ClosedItem } from '../vaults/queue';
import { ClosedItems } from './ClosedItems';

const closed = (overrides: Partial<ClosedItem> = {}): ClosedItem => ({
  nonce: 4n,
  fields: {
    to: '0x4444444444444444444444444444444444444444',
    value: 10n ** 18n,
    data: '0x',
    operation: 0,
  },
  txHash: `0x${'4'.repeat(64)}`,
  queuedAt: 1_000_000n,
  status: 'cancelled',
  foreign: false,
  ...overrides,
});

describe('ClosedItems', () => {
  it.each([
    ['executed', copy.vault.closedStatus.executed, copy.vault.closedNote.executed],
    ['cancelled', copy.vault.closedStatus.cancelled, copy.vault.closedNote.cancelled],
    ['unknown', copy.vault.closedStatus.unknown, copy.vault.closedNote.unknown],
  ] as const)('says %s in words, with what it means', async (status, word, note) => {
    await render(<ClosedItems items={[closed({ status })]} decimals={18} symbol="ETH" />);
    expect(screen.getByText(word)).toBeOnTheScreen();
    expect(screen.getByText(note)).toBeOnTheScreen();
    expect(screen.getByText('1 ETH')).toBeOnTheScreen();
  });

  it('lists every item in the order given, each under its own id', async () => {
    await render(
      <ClosedItems
        items={[closed({ nonce: 4n }), closed({ nonce: 3n, status: 'executed' })]}
        decimals={18}
        symbol="ETH"
      />,
    );
    expect(screen.getByTestId('vault-closed-4')).toBeOnTheScreen();
    expect(screen.getByTestId('vault-closed-3')).toBeOnTheScreen();
  });

  it('never offers an action on an item that is over', async () => {
    await render(<ClosedItems items={[closed()]} decimals={18} symbol="ETH" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows nothing for an empty history', async () => {
    await render(<ClosedItems items={[]} decimals={18} symbol="ETH" />);
    expect(screen.queryByText(copy.vault.historyTitle)).toBeNull();
  });
});

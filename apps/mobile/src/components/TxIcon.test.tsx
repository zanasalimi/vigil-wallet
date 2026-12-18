import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { TxIcon, txStatuses } from './TxIcon';

const hidden = { includeHiddenElements: true };

describe('TxIcon', () => {
  it.each(txStatuses)('shows a corner badge for %s', async (status) => {
    await render(<TxIcon direction="sent" status={status} />);
    expect(screen.getByTestId(`tx-icon-${status}`, hidden)).toBeOnTheScreen();
  });

  it.each(['approval', 'revoke'] as const)('draws the %s glyph', async (direction) => {
    await render(<TxIcon direction={direction} status="confirmed" />);
    expect(screen.getByTestId('tx-icon', hidden)).toBeOnTheScreen();
  });

  it('is the 56 point plate at the large size', async () => {
    await render(<TxIcon direction="sent" status="confirmed" size="lg" />);
    expect(screen.getByTestId('tx-icon', hidden)).toHaveStyle({
      width: theme.size['icon-xl'],
      height: theme.size['icon-xl'],
    });
  });

  it('colours the badge by outcome', async () => {
    const { rerender } = await render(<TxIcon direction="received" status="confirmed" />);
    expect(screen.getByTestId('tx-icon-confirmed', hidden)).toHaveStyle({
      backgroundColor: theme.color.status.safe,
    });
    await rerender(<TxIcon direction="received" status="failed" />);
    expect(screen.getByTestId('tx-icon-failed', hidden)).toHaveStyle({
      backgroundColor: theme.color.status.danger,
    });
  });

  it('is hidden from screen readers because the row names the outcome', async () => {
    await render(<TxIcon direction="sent" status="pending" />);
    expect(screen.getByTestId('tx-icon', hidden)).toHaveProp('accessibilityElementsHidden', true);
  });
});

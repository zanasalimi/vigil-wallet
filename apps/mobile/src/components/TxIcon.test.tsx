import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { TxIcon, txStatuses } from './TxIcon';

const hidden = { includeHiddenElements: true };

describe('TxIcon', () => {
  it.each(txStatuses)('shows a corner badge for %s', async (status) => {
    await render(<TxIcon direction="sent" status={status} />);
    expect(screen.getByTestId(`tx-icon-${status}`, hidden)).toBeOnTheScreen();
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

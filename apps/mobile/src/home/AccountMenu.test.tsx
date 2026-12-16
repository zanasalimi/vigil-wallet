import { render, screen } from '@testing-library/react-native';

import { AccountMenu } from './AccountMenu';

const address = '0x264e0000000000000000000000000000000a9A4C';

describe('AccountMenu', () => {
  it('starts closed and shows the account in the pill', async () => {
    await render(<AccountMenu name="Account 1" address={address} />);
    expect(screen.getByText('Account 1')).toBeOnTheScreen();
    expect(screen.queryByTestId('account-menu')).toBeNull();
  });

  it('exposes the pill as a collapsed button that opens a menu', async () => {
    await render(<AccountMenu name="Account 1" address={address} />);
    expect(screen.getByRole('button', { name: 'Account 1', expanded: false })).toBeOnTheScreen();
  });
});

import { render, screen } from '@testing-library/react-native';
import { useWindowDimensions } from 'react-native';

import { theme } from '../theme';
import { monoFamily } from '../theme/mono';
import { AddressBlock } from './AddressText';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const address = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';

describe('AddressBlock', () => {
  it('shows ten groups in two lines and reads them in groups of four', async () => {
    await render(<AddressBlock address={address} />);
    expect(screen.getByLabelText(/^Address 71C9 0e3a/)).toBeOnTheScreen();
    expect(screen.getByText('0x71C9')).toBeOnTheScreen();
    expect(screen.getByText('8a3F')).toBeOnTheScreen();
    expect(
      screen.getAllByText(/^[0-9a-fA-Fx]{4,6}$/, { includeHiddenElements: true }),
    ).toHaveLength(10);
  });

  it('sets the first and last group bold and the others quieter, at 17', async () => {
    await render(<AddressBlock address={address} />);
    expect(screen.getByText('0x71C9')).toHaveStyle({
      fontSize: theme.typography.address.fontSize,
      color: theme.color.text.primary,
    });
    expect(screen.getByText('0e3a')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('sets the groups in the system monospace', async () => {
    await render(<AddressBlock address={address} />);
    expect(screen.getByText('0e3a')).toHaveStyle({ fontFamily: monoFamily });
    expect(screen.getByText('0x71C9')).toHaveStyle({ fontWeight: '600' });
  });

  it('sets the groups at 15.5 on a screen 370 wide or narrower', async () => {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 360, height: 640, scale: 3, fontScale: 1 });
    await render(<AddressBlock address={address} />);
    expect(screen.getByText('0e3a')).toHaveStyle({
      fontSize: theme.typography['address-sm'].fontSize,
    });
    expect(theme.typography['address-sm'].fontSize).toBe(15.5);
  });
});

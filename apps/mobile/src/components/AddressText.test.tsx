import { render, screen } from '@testing-library/react-native';

import { AddressDiff, AddressText } from './AddressText';

const a = '0x1111111111111111111111111111111111111111';
const b = '0x1111111111111111111111111111111111111112';

describe('AddressText', () => {
  it('reads the address in groups of four for screen readers', async () => {
    await render(<AddressText address={a} />);
    expect(screen.getByLabelText(`Address ${'1111 '.repeat(9)}1111`)).toBeOnTheScreen();
  });

  it('marks nothing by default', async () => {
    await render(<AddressText address={a} />);
    expect(screen.queryAllByTestId('address-mark')).toHaveLength(0);
  });

  it('marks differing characters with bold and underline, not colour', async () => {
    await render(<AddressDiff known={{ label: 'Sara', address: a }} candidate={b} />);
    const marks = screen.getAllByTestId('address-mark');
    expect(marks).toHaveLength(2);
    expect(marks[0]).toHaveStyle({
      textDecorationLine: 'underline',
      fontFamily: 'Geist-SemiBold',
    });
  });

  it('labels both addresses', async () => {
    await render(<AddressDiff known={{ label: 'Sara', address: a }} candidate={b} />);
    expect(screen.getByText('Sara')).toBeOnTheScreen();
    expect(screen.getByText('This address')).toBeOnTheScreen();
  });
});

describe('AddressText alignment', () => {
  const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

  it('starts at the leading edge by default', async () => {
    await render(<AddressText address={address} />);
    expect(screen.getByTestId('address-text')).not.toHaveStyle({ justifyContent: 'center' });
  });

  it('centres the groups when asked, for a centred heading', async () => {
    await render(<AddressText address={address} align="center" />);
    expect(screen.getByTestId('address-text')).toHaveStyle({ justifyContent: 'center' });
  });
});

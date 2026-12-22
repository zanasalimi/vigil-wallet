import { render, screen } from '@testing-library/react-native';

import { AddressDiff, AddressLine, AddressText } from './AddressText';

const a = '0x1111111111111111111111111111111111111111';
const b = '0x1111111111111111111111111111111111111112';

describe('AddressText', () => {
  it('reads the address in groups of four for screen readers', async () => {
    await render(<AddressText address={a} />);
    expect(screen.getByLabelText(`Address ${'1111 '.repeat(9)}1111`)).toBeOnTheScreen();
  });

  it('sets the first and last groups bolder when asked, as the kit does', async () => {
    const spread = `0x${['1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', 'aaaa'].join('')}`;
    await render(<AddressText address={spread} edges />);
    expect(screen.getByTestId('address-text-edge')).toHaveStyle({ fontFamily: 'Geist-SemiBold' });
    for (const edge of ['1', 'a']) {
      for (const char of screen.getAllByText(edge)) {
        expect(char).toHaveStyle({ fontFamily: 'Geist-SemiBold' });
      }
    }
    for (const char of screen.getAllByText('5')) {
      expect(char).not.toHaveStyle({ fontFamily: 'Geist-SemiBold' });
    }
  });

  it('keeps every group the same weight by default', async () => {
    await render(<AddressText address={a} />);
    expect(screen.queryByTestId('address-text-edge')).toBeNull();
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

describe('AddressText differences', () => {
  it('says which groups differ, in words and in the accessible label', async () => {
    await render(<AddressDiff known={{ label: 'Sara', address: a }} candidate={b} />);
    const candidate = screen.getByTestId('address-diff-candidate');
    expect(candidate.props['accessibilityLabel']).toContain('Differs in group 10');
    expect(screen.getAllByText('Differs in group 10')).toHaveLength(2);
  });

  it('lists several groups', async () => {
    const marks = Array.from({ length: 40 }, (_, at) => at < 4 || (at >= 8 && at < 12));
    await render(<AddressText address={a} marks={marks} />);
    expect(screen.getByText('Differs in groups 1 and 3')).toBeOnTheScreen();
  });

  it('adds nothing when no marks are given', async () => {
    await render(<AddressText address={a} />);
    expect(screen.queryByTestId('address-difference')).toBeNull();
  });
});

describe('AddressText alignment', () => {
  const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

  it('starts at the leading edge by default', async () => {
    await render(<AddressText address={address} />);
    expect(screen.getByTestId('address-text-groups')).not.toHaveStyle({ justifyContent: 'center' });
  });

  it('centres the groups when asked, for a centred heading', async () => {
    await render(<AddressText address={address} align="center" />);
    expect(screen.getByTestId('address-text-groups')).toHaveStyle({ justifyContent: 'center' });
  });
});

describe('AddressLine', () => {
  const full = '0x8F3a91C2d1e07Bb4c2a9F0e11D3c4e2B8F3a91C2';

  it('shows the whole address as one string, with the first six and last four characters bold', async () => {
    await render(<AddressLine address={full} />);
    expect(screen.getByTestId('address-line-start')).toHaveTextContent('0x8F3a');
    expect(screen.getByTestId('address-line-start')).toHaveStyle({ fontFamily: 'Geist-SemiBold' });
    expect(screen.getByTestId('address-line-end')).toHaveTextContent('91C2');
    expect(screen.getByTestId('address-line-end')).toHaveStyle({ fontFamily: 'Geist-SemiBold' });
    expect(screen.getByTestId('address-line')).toHaveTextContent(
      `${full.slice(0, 21)}\n${full.slice(21)}`,
      {
        normalizer: (text) => text,
      },
    );
  });

  it('breaks into two equal halves, so no short orphan is left on the second line', async () => {
    await render(<AddressLine address={full} />);
    const half = full.length / 2;
    expect(screen.getByTestId('address-line')).toHaveTextContent(
      `${full.slice(0, half)}\n${full.slice(half)}`,
      { normalizer: (text) => text },
    );
    expect(screen.getByTestId('address-line')).toHaveStyle({ textAlign: 'center' });
  });

  it('sets the middle in the regular weight', async () => {
    await render(<AddressLine address={full} />);
    expect(screen.getByTestId('address-line')).not.toHaveStyle({ fontFamily: 'Geist-SemiBold' });
  });

  it('is read out in groups of four, as the grouped address is', async () => {
    await render(<AddressLine address={full} />);
    expect(screen.getByTestId('address-line').props['accessibilityLabel']).toMatch(
      /^Address 8F3a 91C2 /,
    );
  });
});

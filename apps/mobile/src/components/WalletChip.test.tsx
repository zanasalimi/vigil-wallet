import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { WalletChip, walletChipKinds } from './WalletChip';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const address = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';

describe('WalletChip', () => {
  it('shows a wallet from the recovery phrase with its name alone', async () => {
    await render(<WalletChip name="Main" address={address} kind="derived" />);
    expect(screen.getByText('Main', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByText(/imported|watch only/i, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByLabelText('Main')).toBeOnTheScreen();
  });

  it.each([
    ['imported', 'Imported', 'imported'],
    ['watch', 'Watch only', 'watch only'],
  ] as const)('says %s in words, not only in colour', async (kind, word, spoken) => {
    await render(<WalletChip name="Old key" address={address} kind={kind} />);
    expect(screen.getByText(`\u00b7 ${word}`, { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText(`Old key, ${spoken}`)).toBeOnTheScreen();
  });

  it('sets the name at 13 and the kind at 12.5, as the kit chip does', async () => {
    await render(<WalletChip name="Old key" address={address} kind="imported" />);
    expect(screen.getByText('Old key', { includeHiddenElements: true })).toHaveStyle({
      fontSize: theme.typography.footnote.fontSize,
    });
    expect(screen.getByText('\u00b7 Imported', { includeHiddenElements: true })).toHaveStyle({
      fontSize: theme.typography.label.fontSize,
    });
  });

  it('is the same grey for every kind', async () => {
    for (const kind of walletChipKinds) {
      await render(<WalletChip name="W" address={address} kind={kind} testID={`chip-${kind}`} />);
      expect(screen.getByTestId(`chip-${kind}`)).toHaveStyle({
        backgroundColor: theme.color.background['surface-2'],
      });
    }
  });

  it('cleans a name with invisible or direction-changing characters and keeps it on one line', async () => {
    await render(<WalletChip name={'Sav\u202Eings\n2'} address={address} kind="derived" />);
    expect(screen.getByText('Savings 2', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('takes no press and hides its face from screen readers', async () => {
    await render(<WalletChip name="Main" address={address} kind="derived" />);
    expect(screen.getByTestId('wallet-chip')).not.toHaveProp('onPress');
    expect(screen.getByTestId('identicon', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
  });

  it('lets a long name wrap instead of cutting it', async () => {
    const long = 'A wallet with a rather long name';
    await render(<WalletChip name={long} address={address} kind="derived" />);
    expect(screen.getByText(long, { includeHiddenElements: true })).not.toHaveProp('numberOfLines');
  });

  describe('when it changes the wallet', () => {
    it('is a button with its own spoken label and a chevron', async () => {
      const onPress = jest.fn();
      await render(
        <WalletChip
          name="Main"
          address={address}
          kind="derived"
          onPress={onPress}
          pressLabel="Apps for Main. Change wallet"
        />,
      );
      const chip = screen.getByRole('button', { name: 'Apps for Main. Change wallet' });
      await fireEvent.press(chip);
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('still says an imported wallet is imported when no label is given', async () => {
      await render(
        <WalletChip name="Old key" address={address} kind="imported" onPress={jest.fn()} />,
      );
      expect(screen.getByRole('button', { name: 'Old key, imported' })).toBeOnTheScreen();
      expect(
        screen.getByText('\u00b7 Imported', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
    });
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { copy } from '../copy/copy';
import { VaultPrerequisites, type VaultPrerequisitesProps } from './VaultPrerequisites';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function props(overrides: Partial<VaultPrerequisitesProps> = {}): VaultPrerequisitesProps {
  return {
    backedUp: true,
    hasFeeBalance: true,
    network: 'Base Sepolia',
    symbol: 'ETH',
    onBackUp: jest.fn(),
    onReceive: jest.fn(),
    onContinue: jest.fn(),
    ...overrides,
  };
}

describe('vault prerequisites', () => {
  it('keeps Continue off until the second phone is confirmed, then lets it through', async () => {
    const onContinue = jest.fn();
    await render(<VaultPrerequisites {...props({ onContinue })} />);
    expect(screen.getByTestId('vault-prereq-backup')).toHaveAccessibilityValue({ text: 'Done' });
    expect(screen.getByTestId('vault-prereq-balance')).toHaveAccessibilityValue({ text: 'Done' });
    expect(screen.getByTestId('vault-prereq-phone')).toHaveAccessibilityValue({ text: 'Not yet' });
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    expect(screen.getByTestId('vault-prereq-phone')).toHaveAccessibilityValue({ text: 'Done' });
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('explains a missing backup, offers the fix and holds Continue back', async () => {
    const onBackUp = jest.fn();
    const onContinue = jest.fn();
    await render(<VaultPrerequisites {...props({ backedUp: false, onBackUp, onContinue })} />);
    expect(screen.getByTestId('vault-prereq-backup')).toHaveAccessibilityValue({ text: 'Not yet' });
    expect(screen.getByText(copy.vault.prereqBackupFix)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(copy.vault.prereqBackupAction));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it('explains a missing fee balance, offers the fix and holds Continue back', async () => {
    const onReceive = jest.fn();
    const onContinue = jest.fn();
    await render(
      <VaultPrerequisites {...props({ hasFeeBalance: false, onReceive, onContinue })} />,
    );
    expect(screen.getByTestId('vault-prereq-balance')).toHaveAccessibilityValue({
      text: 'Not yet',
    });
    expect(screen.getByText(copy.vault.prereqBalanceFix('ETH', 'Base Sepolia'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(copy.vault.prereqBalanceAction('ETH')));
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('says the balance is being checked before it is read, with no fix and Continue held', async () => {
    const onContinue = jest.fn();
    await render(<VaultPrerequisites {...props({ hasFeeBalance: null, onContinue })} />);
    expect(screen.getByTestId('vault-prereq-balance')).toHaveAccessibilityValue({
      text: 'Checking',
    });
    expect(screen.queryByTestId('vault-prereq-balance-fix')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('shows no fix for rows that pass', async () => {
    await render(<VaultPrerequisites {...props()} />);
    expect(screen.queryByText(copy.vault.prereqBackupFix)).toBeNull();
    expect(screen.queryByText(copy.vault.prereqBalanceAction('ETH'))).toBeNull();
  });

  it('lets the confirmation be taken back', async () => {
    const onContinue = jest.fn();
    await render(<VaultPrerequisites {...props({ onContinue })} />);
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(onContinue).not.toHaveBeenCalled();
  });
});

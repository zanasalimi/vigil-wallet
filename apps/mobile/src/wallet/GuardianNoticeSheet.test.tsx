import { fireEvent, render, screen } from '@testing-library/react-native';

import { walletCopy } from '../copy/wallets';
import { GuardianNoticeSheet } from './GuardianNoticeSheet';

describe('GuardianNoticeSheet', () => {
  it('says the wallet is now a guardian account and what that means, then closes on Got it', async () => {
    const onDismiss = jest.fn();
    await render(<GuardianNoticeSheet visible name="Savings" onDismiss={onDismiss} />);
    expect(screen.getByText('Savings is now a guardian account')).toBeOnTheScreen();
    expect(screen.getByText(walletCopy.guardianNotice.body)).toBeOnTheScreen();
    expect(screen.queryByText(walletCopy.guardianNotice.sessionsEnded)).toBeNull();
    await fireEvent.press(screen.getByText(walletCopy.guardianNotice.dismiss));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('adds the line about disconnected apps only when apps were disconnected', async () => {
    await render(
      <GuardianNoticeSheet visible name="Savings" sessionsEnded onDismiss={jest.fn()} />,
    );
    expect(screen.getByText(walletCopy.guardianNotice.sessionsEnded)).toBeOnTheScreen();
  });

  it('shows a long name whole', async () => {
    const name = 'A wallet with a rather long name';
    await render(<GuardianNoticeSheet visible name={name} onDismiss={jest.fn()} />);
    expect(screen.getByText(`${name} is now a guardian account`)).toBeOnTheScreen();
  });
});

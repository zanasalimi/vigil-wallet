import { fireEvent, render, screen } from '@testing-library/react-native';

import { testAccount, testServices } from '../../test/fakes/services';
import { markPhraseChecked } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { ReceiveScreen } from './ReceiveScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const account = { ...testAccount, name: 'Account 1' };

async function show(services: WalletServices, backedUp = true, onBackUp = () => undefined) {
  // The sheet follows the persona's real backup status.
  if (backedUp)
    services.persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, 1) }));
  await render(
    <WalletProvider services={services}>
      <ReceiveScreen account={account} onBackUp={onBackUp} onBack={() => undefined} />
    </WalletProvider>,
  );
}

describe('ReceiveScreen', () => {
  it('remembers the copied address for the paste check', async () => {
    const services = testServices();
    const remember = jest.spyOn(services.clipboard, 'remember');
    await show(services);
    await fireEvent.press(screen.getByText('Copy'));
    expect(remember).toHaveBeenCalledWith(testAccount.address);
  });

  it('shows the address, the testnet warning and a testnet badge', async () => {
    await show(testServices());
    expect(screen.getByTestId('receive-qr')).toBeOnTheScreen();
    expect(screen.getByText(/Only send Sepolia test tokens here/)).toBeOnTheScreen();
    expect(screen.getByText('Testnet')).toBeOnTheScreen();
  });

  it('names the account, tells the sender which network to pick and keeps the guardian on the code', async () => {
    await show(testServices());
    expect(screen.getByText('Works on every network')).toBeOnTheScreen();
    expect(screen.getByText(/Ask the sender to choose Sepolia/)).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('centres the address under the centred title', async () => {
    await show(testServices());
    expect(screen.getByTestId('receive-address-groups')).toHaveStyle({ justifyContent: 'center' });
  });

  it('copies the address and confirms it', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByText('Copy'));
    expect(services.copied).toEqual([testAccount.address]);
    expect(screen.getByText('Address copied')).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-mark', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('shares the plain address', async () => {
    const services = testServices();
    await show(services);
    await fireEvent.press(screen.getByText('Share'));
    expect(services.shared).toEqual([testAccount.address]);
  });

  it('asks for a backup first when there is none, once', async () => {
    const services = testServices();
    const onBackUp = jest.fn();
    await show(services, false, onBackUp);
    expect(screen.getByText('Back up before you receive')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Show my address anyway'));
    expect(services.persona.get().receiveBackupSheetSeen).toBe(true);
    expect(onBackUp).not.toHaveBeenCalled();
  });

  it('opens the backup flow from the sheet', async () => {
    const onBackUp = jest.fn();
    await show(testServices(), false, onBackUp);
    await fireEvent.press(screen.getByText('Back up now'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it('does not show the backup sheet again once dismissed', async () => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
    await show(services, false);
    expect(screen.queryByText('Back up before you receive')).toBeNull();
  });
});

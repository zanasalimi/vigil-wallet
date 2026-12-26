import { fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { advancedSecurityCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { AdvancedSecurityScreen } from './AdvancedSecurityScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
async function mount(duress = false) {
  const vault = fakeVault();
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const onSecondWallet = jest.fn();
  const onSecondPassword = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault, persona })}>
      <AdvancedSecurityScreen
        onBack={jest.fn()}
        onSecondPassword={onSecondPassword}
        onSecondWallet={onSecondWallet}
      />
    </WalletProvider>,
  );
  return { vault, onSecondWallet, onSecondPassword };
}

describe('AdvancedSecurityScreen', () => {
  it('has two rows with their words and no value, badge or count', async () => {
    const { vault } = await mount();
    expect(screen.getByRole('header', { name: advancedSecurityCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(advancedSecurityCopy.secondPassword)).toBeOnTheScreen();
    expect(screen.getByText(advancedSecurityCopy.secondPasswordSubtitle)).toBeOnTheScreen();
    expect(screen.getByText(advancedSecurityCopy.secondWallet)).toBeOnTheScreen();
    expect(screen.getByText(advancedSecurityCopy.secondWalletSubtitle)).toBeOnTheScreen();
    expect(screen.queryByText(/\b(on|off|set|\d+)\b/i)).toBeNull();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('opens the second wallet', async () => {
    const { onSecondWallet } = await mount();
    await fireEvent.press(screen.getByTestId('advanced-second-wallet'));
    expect(onSecondWallet).toHaveBeenCalledTimes(1);
  });

  it('opens the second password page', async () => {
    const { onSecondPassword } = await mount();
    await fireEvent.press(screen.getByTestId('advanced-second-password'));
    expect(onSecondPassword).toHaveBeenCalledTimes(1);
  });

  it('is the same screen in both wallets', async () => {
    await mount(false);
    const first = screenTexts();
    await screen.unmount();
    await mount(true);
    expect(screenTexts()).toEqual(first);
  });
});

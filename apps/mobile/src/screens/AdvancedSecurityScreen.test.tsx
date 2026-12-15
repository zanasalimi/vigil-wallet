import { fireEvent, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { advancedSecurityCopy, secondPasswordCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { AdvancedSecurityScreen } from './AdvancedSecurityScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

async function mount(duress = false) {
  const vault = fakeVault();
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const onSecondWallet = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault, persona })}>
      <AdvancedSecurityScreen onBack={jest.fn()} onSecondWallet={onSecondWallet} />
    </WalletProvider>,
  );
  return { vault, onSecondWallet };
}

beforeEach(() => {
  secretFieldHarness.reset();
});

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

  it('opens the second password sheet', async () => {
    await mount();
    expect(screen.queryByText(secondPasswordCopy.warning)).toBeNull();
    await fireEvent.press(screen.getByTestId('advanced-second-password'));
    expect(screen.getByText(secondPasswordCopy.warning)).toBeOnTheScreen();
  });

  it('is the same screen in both wallets', async () => {
    await mount(false);
    const first = screenTexts();
    await screen.unmount();
    await mount(true);
    expect(screenTexts()).toEqual(first);
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { secondPasswordCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { SecondPasswordIntroScreen } from './SecondPasswordIntroScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

async function mount(duress = false) {
  const vault = fakeVault();
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const onBack = jest.fn();
  const onStart = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault, persona })}>
      <SecondPasswordIntroScreen onBack={onBack} onStart={onStart} />
    </WalletProvider>,
  );
  return { vault, onBack, onStart };
}

describe('SecondPasswordIntroScreen', () => {
  it('names the page, explains the second password and lists three promises', async () => {
    await mount();
    expect(screen.getByRole('header', { name: secondPasswordCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.intro.title)).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.intro.body)).toBeOnTheScreen();
    for (const point of secondPasswordCopy.intro.points) {
      expect(screen.getByText(point.text)).toBeOnTheScreen();
    }
  });

  it('sets the button 34 above the bottom edge and the promises in 15 over 20 text, as the kit does', async () => {
    await mount();
    expect(screen.getByTestId('screen-footer')).toHaveStyle({ paddingBottom: 34 });
    for (const point of secondPasswordCopy.intro.points) {
      expect(screen.getByText(point.text)).toHaveStyle({ fontSize: 15, lineHeight: 20 });
    }
    for (const icon of screen.getAllByTestId('intro-point-icon', { includeHiddenElements: true })) {
      expect(icon).toHaveProp('width', 20);
    }
  });

  it('starts setting one from a full-width button', async () => {
    const { onStart } = await mount();
    await fireEvent.press(screen.getByRole('button', { name: secondPasswordCopy.intro.start }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('goes back', async () => {
    const { onBack } = await mount();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('keeps the screen out of screenshots', async () => {
    const { vault } = await mount();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('reads the same in both wallets', async () => {
    await mount(false);
    const first = screenTexts();
    await screen.unmount();
    await mount(true);
    expect(screenTexts()).toEqual(first);
  });
});

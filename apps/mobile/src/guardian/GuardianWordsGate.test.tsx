import { fireEvent, render, screen } from '@testing-library/react-native';
import { useWindowDimensions } from 'react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { guardianWordsCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { GuardianWordsGate } from './GuardianWordsGate';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const gate = guardianWordsCopy.gate;

async function mount(duress = false) {
  const vault = fakeVault();
  const onBackUp = jest.fn();
  const onCancel = jest.fn();
  await render(
    <WalletProvider
      services={testServices({
        vault,
        persona: createStore<PersonaData>({ ...emptyPersona, duressSet: duress }),
      })}
    >
      <GuardianWordsGate onBackUp={onBackUp} onCancel={onCancel} />
    </WalletProvider>,
  );
  return { vault, onBackUp, onCancel };
}

describe('GuardianWordsGate', () => {
  it('says why the guardian words come first and keeps the screen out of captures', async () => {
    const { vault } = await mount();
    expect(screen.getByRole('header', { name: gate.title })).toBeOnTheScreen();
    expect(screen.getByText(gate.body)).toBeOnTheScreen();
    expect(screen.getByText(guardianWordsCopy.explainer)).toBeOnTheScreen();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('shows the two sets as one labelled list of two cards', async () => {
    await mount();
    expect(screen.getByLabelText(gate.list)).toBeOnTheScreen();
    expect(screen.getByText(gate.walletCardTitle)).toBeOnTheScreen();
    expect(screen.getByText(gate.walletCardBody)).toBeOnTheScreen();
    expect(screen.getByText(gate.guardianCardTitle)).toBeOnTheScreen();
    expect(screen.getByText(gate.guardianCardBody)).toBeOnTheScreen();
  });

  it('lays the cards out side by side, and stacks them on large text', async () => {
    await mount();
    expect(screen.getByTestId('gate-cards')).toHaveStyle({ flexDirection: 'row' });
    await screen.unmount();
    jest.mocked(useWindowDimensions).mockReturnValue({
      width: 390,
      height: 844,
      scale: 3,
      fontScale: 2,
    });
    await mount();
    expect(screen.getByTestId('gate-cards')).toHaveStyle({ flexDirection: 'column' });
    jest.mocked(useWindowDimensions).mockReturnValue({
      width: 390,
      height: 844,
      scale: 3,
      fontScale: 1,
    });
  });

  it('has one primary action and a cancel that joins nothing', async () => {
    const { onBackUp, onCancel } = await mount();
    await fireEvent.press(screen.getByText(gate.primary));
    expect(onBackUp).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText(gate.cancel));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/later/i)).toBeNull();
  });

  it('reads the same in both wallets', async () => {
    await mount(false);
    const first = screenTexts();
    await screen.unmount();
    await mount(true);
    expect(screenTexts()).toEqual(first);
  });
});

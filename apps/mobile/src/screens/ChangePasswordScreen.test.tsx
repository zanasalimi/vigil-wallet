import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { changePasswordCopy } from '../copy/settings';
import { WalletProvider } from '../wallet/context';
import { ChangePasswordScreen } from './ChangePasswordScreen';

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

async function mount() {
  const vault = fakeVault();
  const onBack = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault })}>
      <ChangePasswordScreen onBack={onBack} />
    </WalletProvider>,
  );
  return { vault, onBack };
}

beforeEach(() => {
  secretFieldHarness.reset();
});

describe('ChangePasswordScreen', () => {
  it('asks in the native field for the change and keeps the screen out of captures', async () => {
    const { vault } = await mount();
    expect(screen.getByRole('header', { name: changePasswordCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(changePasswordCopy.body)).toBeOnTheScreen();
    expect(secretFieldHarness.latest().purpose).toBe('change');
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it.each([
    ['wrong', changePasswordCopy.wrong],
    ['different_required', changePasswordCopy.different],
    ['weak', changePasswordCopy.different],
    ['mismatch', changePasswordCopy.mismatch],
    ['failed', changePasswordCopy.failed],
  ] as const)('says %s in words and keeps the field', async (outcome, words) => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome });
    });
    expect(screen.getByText(words)).toBeOnTheScreen();
    expect(screen.getByTestId('secret-field-change')).toBeOnTheScreen();
  });

  it('says a lock-out in words', async () => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'locked_out', remainingMs: 30_000 });
    });
    expect(screen.getByText(changePasswordCopy.lockedOut)).toBeOnTheScreen();
  });

  it('clears the error when the person types again', async () => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'wrong' });
    });
    await act(() => {
      secretFieldHarness.state(false);
    });
    expect(screen.queryByText(changePasswordCopy.wrong)).toBeNull();
  });

  it('confirms the change and leaves with Done', async () => {
    const { onBack } = await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'done' });
    });
    expect(screen.getAllByText(changePasswordCopy.saved).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('secret-field-change')).toBeNull();
    await fireEvent.press(screen.getByText(changePasswordCopy.done));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('goes back when the native field is cancelled', async () => {
    const { onBack } = await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'cancelled' });
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

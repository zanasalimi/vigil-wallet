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
  it('asks for the current password and a new pair in one native field', async () => {
    const { vault } = await mount();
    expect(screen.getByRole('header', { name: changePasswordCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(changePasswordCopy.body)).toBeOnTheScreen();
    expect(secretFieldHarness.latest()).toMatchObject({
      purpose: 'replace',
      submitLabel: 'change',
    });
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('lets a drag close the keyboard, which can lie over the button', async () => {
    await mount();
    expect(screen.getByTestId('change-password-scroll').props).toMatchObject({
      keyboardDismissMode: 'on-drag',
      keyboardShouldPersistTaps: 'handled',
    });
  });

  it('goes back from the bar', async () => {
    const { onBack } = await mount();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each(['wrong', 'different_required', 'weak', 'mismatch'] as const)(
    'leaves a %s answer to the field, which words it under the right entry',
    async (outcome) => {
      await mount();
      await act(() => {
        secretFieldHarness.emit({ outcome });
      });
      expect(screen.queryByText(changePasswordCopy.failed)).toBeNull();
      expect(screen.queryByText(changePasswordCopy.saved)).toBeNull();
    },
  );

  it('says it could not change the password when the signer fails', async () => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'failed' });
    });
    expect(screen.getByText(changePasswordCopy.failed)).toBeOnTheScreen();
  });

  it('clears that message when the person submits again', async () => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'failed' });
    });
    await act(() => {
      secretFieldHarness.latest().onSubmitting?.(true);
    });
    expect(screen.queryByText(changePasswordCopy.failed)).toBeNull();
  });

  it('says the password changed and shows a fresh form for the next time', async () => {
    await mount();
    const before = secretFieldHarness.mounted.length;
    await act(() => {
      secretFieldHarness.emit({ outcome: 'done' });
    });
    expect(screen.getByText(changePasswordCopy.saved)).toBeOnTheScreen();
    expect(secretFieldHarness.mounted.length).toBeGreaterThan(before);
    expect(screen.getByTestId('secret-field-replace')).toBeOnTheScreen();
  });
});

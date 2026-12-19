import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { eraseCopy } from '../copy/backup';
import { emptyPersona, markPhraseChecked } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { ResetScreen } from './ResetScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(
  backedUp: boolean,
  reset: () => Promise<boolean> = () => Promise.resolve(true),
  duress = false,
) {
  const resetFn = jest.fn(reset);
  const vault = fakeVault();
  const persona = createStore({
    ...emptyPersona,
    duressSet: duress,
    backup: backedUp ? markPhraseChecked(emptyPersona.backup, 1) : emptyPersona.backup,
  });
  const services = testServices({
    vault,
    persona,
    lifecycle: { lock: jest.fn(), reset: resetFn },
  });
  const onBackUp = jest.fn();
  await render(
    <WalletProvider services={services}>
      <ResetScreen onBack={jest.fn()} onBackUp={onBackUp} />
    </WalletProvider>,
  );
  return { reset: resetFn, onBackUp, vault };
}

async function press(id: string) {
  await fireEvent.press(screen.getByTestId(id));
}

describe('ResetScreen', () => {
  it('names the one verb, lists what happens and keeps the screen private', async () => {
    const { vault } = await mount(true);
    expect(screen.getByRole('header', { name: eraseCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.intro('Main'))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.rows.keys)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.rows.money)).toBeOnTheScreen();
    expect(screen.queryByText(/reset/i)).toBeNull();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('goes back with the chevron, as the kit draws it, not with a close cross', async () => {
    await mount(true);
    expect(screen.getByLabelText('Back')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Close')).toBeNull();
  });

  it('sets each consequence in 15 over 20 text beside a 20 icon, as the kit does', async () => {
    await mount(true);
    expect(screen.getByText(eraseCopy.rows.keys)).toHaveStyle({ fontSize: 15, lineHeight: 20 });
    for (const icon of screen.getAllByTestId('reset-row-icon', { includeHiddenElements: true }))
      expect(icon).toHaveProp('width', 20);
  });

  it('shows the backup status in words, with the file date when there is one', async () => {
    await mount(true);
    expect(screen.getByLabelText(new RegExp(eraseCopy.status.ok))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.status.okLine(true, null))).toBeOnTheScreen();
  });

  it('with a backup there is one red button, and it asks in a dialog before erasing', async () => {
    const { reset } = await mount(true);
    expect(screen.queryByTestId('reset-backup-first')).toBeNull();
    await press('reset-erase');
    expect(reset).not.toHaveBeenCalled();
    expect(await screen.findByText(eraseCopy.dialog.backed.title('Main'))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.dialog.backed.body)).toBeOnTheScreen();
    await press('dialog-confirm');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('Cancel in the dialog erases nothing', async () => {
    const { reset } = await mount(true);
    await press('reset-erase');
    await press('dialog-cancel');
    expect(reset).not.toHaveBeenCalled();
  });

  it('without a backup the main action is Back up first and Erase anyway asks again', async () => {
    const { reset, onBackUp } = await mount(false);
    expect(screen.getByLabelText(new RegExp(eraseCopy.status.none))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.status.noneLine(null))).toBeOnTheScreen();
    await press('reset-backup-first');
    expect(onBackUp).toHaveBeenCalledTimes(1);
    await press('reset-erase');
    expect(await screen.findByText(eraseCopy.dialog.none.title)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.dialog.none.body(null))).toBeOnTheScreen();
    await press('dialog-cancel');
    expect(onBackUp).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
    await press('reset-erase');
    await press('dialog-confirm');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('says Erasing after two seconds and offers Keep waiting after ten', async () => {
    await mount(true, () => new Promise(() => undefined));
    await press('reset-erase');
    await press('dialog-confirm');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getAllByText(eraseCopy.erasing).length).toBeGreaterThan(0);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(eraseCopy.stuck)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.keepWaiting)).toBeOnTheScreen();
  });

  it('says nothing when the person backs out of the password', async () => {
    await mount(true, () => Promise.resolve(false));
    await press('reset-erase');
    await press('dialog-confirm');
    expect(screen.queryByText(eraseCopy.failed)).toBeNull();
  });

  it('says a failed erase in words', async () => {
    await mount(true, () => Promise.reject(new Error('native')));
    await press('reset-erase');
    await press('dialog-confirm');
    expect(screen.getByText(eraseCopy.failed)).toBeOnTheScreen();
  });

  it('reads the same in both wallets', async () => {
    await mount(true);
    const first = screenTexts();
    await screen.unmount();
    await mount(true, undefined, true);
    expect(screenTexts()).toEqual(first);
  });
});

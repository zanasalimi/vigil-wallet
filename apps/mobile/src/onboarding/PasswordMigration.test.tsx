import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { fakeVault } from '../../test/fakes/vault';
import { migrationCopy } from '../copy/migration';
import { theme } from '../theme';
import { PasswordMigration } from './PasswordMigration';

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

beforeEach(() => {
  secretFieldHarness.reset();
});
afterEach(() => {
  jest.restoreAllMocks();
});

const answer = async (outcome: string) => {
  await act(() => {
    secretFieldHarness.emit({ outcome } as never);
  });
};

async function setup() {
  const vault = fakeVault();
  const shell = { finishMigration: jest.fn(() => Promise.resolve()) };
  await render(<PasswordMigration shell={shell} vault={vault} />);
  return { vault, shell };
}

describe('S79 password after the update', () => {
  it('asks for the password and its repeat in one native field, then asks about a second one', async () => {
    await setup();
    expect(screen.getByText(migrationCopy.title)).toBeOnTheScreen();
    expect(secretFieldHarness.latest().purpose).toBe('change');
    expect(secretFieldHarness.latest().repeat).toBe(true);
    expect(screen.getByTestId('onboarding-bar-title')).toHaveTextContent(migrationCopy.step(1, 2));
    await answer('done');
    expect(await screen.findByTestId('migration-second')).toBeOnTheScreen();
    expect(screen.getByTestId('onboarding-bar-title')).toHaveTextContent(migrationCopy.step(2, 2));
  });

  it.each(['weak', 'different_required', 'mismatch'])(
    'leaves a %s entry to the field, which words it once, and shows nothing else',
    async (outcome) => {
      await setup();
      await answer(outcome);
      expect(screen.queryByText(migrationCopy.failed)).toBeNull();
      expect(screen.queryByTestId('migration-problem')).toBeNull();
      expect(secretFieldHarness.latest().purpose).toBe('change');
    },
  );

  it('says a save failure once, in a toast that goes by itself', async () => {
    jest.useFakeTimers();
    await setup();
    await answer('failed');
    expect(screen.getByText(migrationCopy.failed)).toBeOnTheScreen();
    expect(screen.getAllByText(migrationCopy.failed)).toHaveLength(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-snackbar'] + 1000);
    });
    expect(screen.queryByText(migrationCopy.failed)).toBeNull();
    jest.useRealTimers();
  });

  it('clears the failure when the person tries again', async () => {
    await setup();
    await answer('failed');
    await act(() => {
      secretFieldHarness.latest().onSubmitting?.(true);
    });
    expect(screen.queryByText(migrationCopy.failed)).toBeNull();
  });

  it('finishes without a second password on "I do not use one"', async () => {
    const { shell } = await setup();
    await answer('done');
    await fireEvent.press(await screen.findByTestId('migration-skip'));
    expect(shell.finishMigration).not.toHaveBeenCalled();
    expect(screen.getByText(migrationCopy.doneTitle)).toBeOnTheScreen();
    expect(screen.getByText(migrationCopy.doneBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('migration-open'));
    expect(shell.finishMigration).toHaveBeenCalled();
  });

  it('sets a second password after a full hold, then finishes', async () => {
    jest.useFakeTimers();
    const { vault, shell } = await setup();
    await answer('done');
    const hold = await screen.findByTestId('migration-set-second');
    await fireEvent(hold, 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1300);
    });
    expect(vault.calls).toContain('setSecondPassword');
    expect(await screen.findByTestId('migration-done')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('migration-open'));
    expect(shell.finishMigration).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('says so and stays when the second password fails', async () => {
    jest.useFakeTimers();
    const { vault, shell } = await setup();
    vault.results.duress = 'failed';
    await answer('done');
    await fireEvent(await screen.findByTestId('migration-set-second'), 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1300);
    });
    expect(screen.getByText(migrationCopy.secondFailed)).toBeOnTheScreen();
    expect(shell.finishMigration).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('swallows hardware Back so the old PIN is never left half replaced', async () => {
    let back: (() => boolean | null | undefined) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      back = () => handler({} as never);
      return { remove: jest.fn() };
    });
    await setup();
    expect(back?.()).toBe(true);
  });

  it('blocks screenshots', async () => {
    const { vault } = await setup();
    expect(vault.calls).toContain('setScreenSecure:true');
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { BackupWarningSheet } from './BackupWarningSheet';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

async function show(state?: 'default' | 'disabled') {
  const onBackUp = jest.fn();
  const onLater = jest.fn();
  await render(
    <BackupWarningSheet
      visible
      onBackUp={onBackUp}
      onLater={onLater}
      {...(state === undefined ? {} : { state })}
    />,
  );
  return { onBackUp, onLater };
}

describe('BackupWarningSheet', () => {
  it('says what is at stake in plain words', async () => {
    await show();
    expect(screen.getByText('Back up before you receive')).toBeOnTheScreen();
    expect(
      screen.getByText('If you lose this phone before backing up, anything you receive is lost.'),
    ).toBeOnTheScreen();
  });

  it('offers Back up now and a quiet Later', async () => {
    const { onBackUp, onLater } = await show();
    await fireEvent.press(screen.getByText('Back up now'));
    await fireEvent.press(screen.getByText('Later'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('ignores both actions while disabled', async () => {
    const { onBackUp, onLater } = await show('disabled');
    await fireEvent.press(screen.getByText('Back up now'));
    await fireEvent.press(screen.getByText('Later'));
    expect(onBackUp).not.toHaveBeenCalled();
    expect(onLater).not.toHaveBeenCalled();
  });

  it('renders nothing while hidden', async () => {
    await render(<BackupWarningSheet visible={false} onBackUp={jest.fn()} onLater={jest.fn()} />);
    expect(screen.queryByText('Back up before you receive')).toBeNull();
  });
});

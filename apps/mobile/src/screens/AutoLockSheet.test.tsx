import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { autoLockCopy } from '../copy/settings';
import { autoLockChoices } from '../wallet/settings';
import { theme } from '../theme';
import { AutoLockSheet } from './AutoLockSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const base = () => ({
  visible: true,
  value: '1m' as const,
  onChange: jest.fn(),
  onDismiss: jest.fn(),
});

describe('AutoLockSheet', () => {
  it('lists the four choices with the helper and marks one minute as recommended', async () => {
    await render(<AutoLockSheet {...base()} />);
    expect(screen.getByText(autoLockCopy.title)).toBeOnTheScreen();
    for (const choice of autoLockChoices) {
      expect(screen.getByText(autoLockCopy.choices[choice])).toBeOnTheScreen();
    }
    expect(screen.getByText(autoLockCopy.helper(true))).toBeOnTheScreen();
    expect(screen.getAllByText(autoLockCopy.recommended)).toHaveLength(1);
    expect(screen.getByTestId('auto-lock-1m')).toBeSelected();
  });

  it('reports the chosen delay and closes with the header button, not a Done button', async () => {
    const props = base();
    await render(<AutoLockSheet {...props} />);
    await fireEvent.press(screen.getByTestId('auto-lock-15m'));
    expect(props.onChange).toHaveBeenCalledWith('15m');
    expect(screen.queryByTestId('auto-lock-done')).toBeNull();
    await fireEvent.press(screen.getByTestId('sheet-close'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('names fingerprint, not Face ID, on Android', async () => {
    const original = Platform.OS;
    Platform.OS = 'android';
    await render(<AutoLockSheet {...base()} />);
    expect(screen.getByText(autoLockCopy.helper(false))).toBeOnTheScreen();
    expect(screen.queryByText(/Face ID/)).toBeNull();
    Platform.OS = original;
  });

  it('holds every choice still while disabled', async () => {
    const props = base();
    await render(<AutoLockSheet {...props} disabled />);
    await fireEvent.press(screen.getByTestId('auto-lock-5m'));
    expect(props.onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('auto-lock-5m')).toBeDisabled();
  });

  it('renders nothing while closed', async () => {
    await render(<AutoLockSheet {...base()} visible={false} />);
    expect(screen.queryByText(autoLockCopy.title)).toBeNull();
  });

  it('draws the choices as compact option rows with an 8 point gap', async () => {
    await render(<AutoLockSheet {...base()} />);
    expect(screen.getByTestId('auto-lock-5m')).toHaveStyle({
      paddingVertical: theme.space['3.5'],
      borderColor: 'transparent',
    });
    expect(screen.getByTestId('auto-lock-list')).toHaveStyle({ gap: theme.space['2'] });
  });
});

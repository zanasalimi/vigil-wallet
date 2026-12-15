import { fireEvent, render, screen } from '@testing-library/react-native';

import { autoLockCopy } from '../copy/settings';
import { autoLockChoices } from '../wallet/settings';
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
    expect(screen.getByText(autoLockCopy.helper)).toBeOnTheScreen();
    expect(screen.getAllByText(autoLockCopy.recommended)).toHaveLength(1);
    expect(screen.getByTestId('auto-lock-1m')).toBeSelected();
  });

  it('reports the chosen delay and closes with Done', async () => {
    const props = base();
    await render(<AutoLockSheet {...props} />);
    await fireEvent.press(screen.getByTestId('auto-lock-15m'));
    expect(props.onChange).toHaveBeenCalledWith('15m');
    await fireEvent.press(screen.getByTestId('auto-lock-done'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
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
});

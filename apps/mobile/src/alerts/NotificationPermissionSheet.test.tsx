import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { alertsCopy } from '../copy/alerts';
import { NotificationPermissionSheet } from './NotificationPermissionSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

async function setup(
  permission: 'undetermined' | 'settings',
  turnOnTo: 'granted' | 'settings' = 'granted',
) {
  const turnOn = jest.fn(() => Promise.resolve(turnOnTo));
  const openSettings = jest.fn();
  const onDismiss = jest.fn();
  const view = await render(
    <NotificationPermissionSheet
      visible
      permission={permission}
      turnOn={turnOn}
      openSettings={openSettings}
      onDismiss={onDismiss}
    />,
  );
  return { view, turnOn, openSettings, onDismiss };
}

describe('NotificationPermissionSheet', () => {
  it('asks first and closes once allowed', async () => {
    const { view, turnOn, onDismiss } = await setup('undetermined');
    expect(view.getByText(alertsCopy.permission.sheetBody)).toBeTruthy();
    await fireEvent.press(view.getByText(alertsCopy.permission.turnOn));
    await waitFor(() => {
      expect(onDismiss).toHaveBeenCalled();
    });
    expect(turnOn).toHaveBeenCalled();
  });

  it('stays open after a refusal', async () => {
    const { view, turnOn, onDismiss } = await setup('undetermined', 'settings');
    await fireEvent.press(view.getByText(alertsCopy.permission.turnOn));
    await waitFor(() => {
      expect(turnOn).toHaveBeenCalled();
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('sends a blocked person to Settings', async () => {
    const { view, openSettings, onDismiss } = await setup('settings');
    expect(view.getByText(alertsCopy.permission.blocked)).toBeTruthy();
    await fireEvent.press(view.getByText(alertsCopy.permission.openSettings));
    expect(openSettings).toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalled();
  });

  it('can be put off', async () => {
    const { view, onDismiss } = await setup('undetermined');
    await fireEvent.press(view.getByText(alertsCopy.permission.notNow));
    expect(onDismiss).toHaveBeenCalled();
  });
});

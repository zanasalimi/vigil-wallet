import { fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from '../components/haptics';
import { prePromptCopy } from '../copy/approvals';
import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { NotificationPrePrompt } from './NotificationPrePrompt';
import type { NotificationPermission, NotificationsPort } from './port';

jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function port(afterAsk: NotificationPermission) {
  const request = jest.fn(() => Promise.resolve(afterAsk));
  const value: NotificationsPort = {
    platform: 'android',
    permission: () => Promise.resolve('ask'),
    request,
    token: () => Promise.resolve(null),
    openSettings: () => undefined,
    showAlertNotification: () => Promise.resolve(),
  };
  return { value, request };
}

async function show(afterAsk: NotificationPermission, visible = true) {
  const services = testServices();
  const { value, request } = port(afterAsk);
  services.alerts.notifications = value;
  jest.spyOn(services.backend, 'registerPush').mockResolvedValue({ ok: true });
  const onDone = jest.fn();
  await render(
    <WalletProvider services={services}>
      <NotificationPrePrompt visible={visible} onDone={onDone} />
    </WalletProvider>,
  );
  return { onDone, request };
}

beforeEach(() => {
  jest.mocked(haptic).mockClear();
});

describe('NotificationPrePrompt', () => {
  it('explains first, in plain words, with Allow alerts and Not now', async () => {
    await show('granted');
    expect(screen.getByText(prePromptCopy.title)).toBeOnTheScreen();
    expect(screen.getByText(prePromptCopy.body)).toBeOnTheScreen();
    expect(screen.getByText(prePromptCopy.allow)).toBeOnTheScreen();
    expect(screen.getByText(prePromptCopy.notNow)).toBeOnTheScreen();
  });

  it('shows nothing while hidden', async () => {
    await show('granted', false);
    expect(screen.queryByText(prePromptCopy.title)).toBeNull();
  });

  it('opens the system prompt only after Allow alerts and reports granted', async () => {
    const { onDone, request } = await show('granted');
    expect(request).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(prePromptCopy.allow));
    await screen.findByText(prePromptCopy.allow).catch(() => undefined);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('granted');
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('reports denied when the person refuses the system prompt', async () => {
    const { onDone } = await show('settings');
    await fireEvent.press(screen.getByText(prePromptCopy.allow));
    await screen.findByText(prePromptCopy.allow).catch(() => undefined);
    expect(onDone).toHaveBeenCalledWith('denied');
    expect(haptic).toHaveBeenCalledWith('warning');
  });

  it('asks nothing on Not now', async () => {
    const { onDone, request } = await show('granted');
    await fireEvent.press(screen.getByText(prePromptCopy.notNow));
    expect(request).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledWith('later');
    expect(haptic).not.toHaveBeenCalledWith('success');
    expect(haptic).not.toHaveBeenCalledWith('warning');
  });
});

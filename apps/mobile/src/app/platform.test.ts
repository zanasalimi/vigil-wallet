import * as Clipboard from 'expo-clipboard';
import { Linking, Share } from 'react-native';

import { clipboardClearMs, createPlatform } from './platform';

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('')),
}));

const setString = jest.mocked(Clipboard.setStringAsync);
const getString = jest.mocked(Clipboard.getStringAsync);

beforeEach(() => {
  jest.useFakeTimers();
  setString.mockClear();
  getString.mockReset();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('createPlatform', () => {
  it('copies text and clears it again after the timeout', async () => {
    getString.mockResolvedValue('0xabc');
    await createPlatform().copyText('0xabc');
    expect(setString).toHaveBeenCalledWith('0xabc');
    await jest.advanceTimersByTimeAsync(clipboardClearMs);
    expect(setString).toHaveBeenLastCalledWith('');
  });

  it('leaves the clipboard alone when the user copied something else meanwhile', async () => {
    getString.mockResolvedValue('something else');
    await createPlatform().copyText('0xabc');
    await jest.advanceTimersByTimeAsync(clipboardClearMs);
    expect(setString).toHaveBeenCalledTimes(1);
  });

  it('reads pasted text', async () => {
    getString.mockResolvedValue('hello');
    await expect(createPlatform().readText()).resolves.toBe('hello');
  });
});

describe('createPlatform system hooks', () => {
  it('shares the text as a message', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await createPlatform().shareText('0xabc');
    expect(share).toHaveBeenCalledWith({ message: '0xabc' });
  });

  it('opens the system settings', () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    createPlatform().openSystemSettings();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { haptic } from './haptics';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Soft: 'soft', Rigid: 'rigid' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  AndroidHaptics: { Confirm: 'confirm', Reject: 'reject', Clock_Tick: 'clock-tick' },
}));

const setPlatform = (os: 'ios' | 'android') => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
};

afterEach(() => {
  jest.clearAllMocks();
});

describe('haptic soft', () => {
  it('is a soft impact on iOS', () => {
    setPlatform('ios');
    haptic('soft');
    expect(Haptics.impactAsync).toHaveBeenCalledWith('soft');
  });

  it('is a clock tick on Android, where a soft impact does not exist', () => {
    setPlatform('android');
    haptic('soft');
    expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledWith('clock-tick');
  });
});

import { renderHook, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { useTorchAvailable } from './useTorchAvailable';

const mockAvailable = jest.fn<Promise<boolean>, []>();

jest.mock('expo-camera', () => ({
  CameraView: { isAvailableAsync: () => mockAvailable() },
}));

afterEach(() => {
  Platform.OS = 'ios';
  mockAvailable.mockReset();
});

describe('useTorchAvailable', () => {
  it.each(['android', 'ios'] as const)(
    'never asks the camera module on %s, where the call does not exist',
    async (os) => {
      Platform.OS = os;
      mockAvailable.mockRejectedValue(new Error('not available on this platform'));
      const { result } = await renderHook(() => useTorchAvailable());
      expect(result.current).toBe(true);
      expect(mockAvailable).not.toHaveBeenCalled();
    },
  );

  it('hides the torch on the web when there is no camera', async () => {
    Platform.OS = 'web';
    mockAvailable.mockResolvedValue(false);
    const { result } = await renderHook(() => useTorchAvailable());
    await waitFor(() => {
      expect(result.current).toBe(false);
    });
  });

  it('keeps the torch on the web when the check fails', async () => {
    Platform.OS = 'web';
    mockAvailable.mockRejectedValue(new Error('blocked'));
    const { result } = await renderHook(() => useTorchAvailable());
    await waitFor(() => {
      expect(mockAvailable).toHaveBeenCalledTimes(1);
    });
    expect(result.current).toBe(true);
  });
});

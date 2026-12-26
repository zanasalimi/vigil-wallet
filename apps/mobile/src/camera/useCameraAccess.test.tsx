import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { cameraAccessFrom, useCameraAccess } from './useCameraAccess';

type Listener = (state: string) => void;

const mockRead = jest.fn();
const mockAsk = jest.fn();
let mockPermission: { status: string; granted: boolean; canAskAgain: boolean } | null = null;

jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [mockPermission, mockAsk, mockRead],
}));

describe('cameraAccessFrom', () => {
  it('waits as undetermined until the system has answered', () => {
    expect(cameraAccessFrom(null)).toBe('undetermined');
  });

  it('maps every answer the system can give', () => {
    expect(cameraAccessFrom({ status: 'undetermined', granted: false, canAskAgain: true })).toBe(
      'undetermined',
    );
    expect(cameraAccessFrom({ status: 'denied', granted: false, canAskAgain: true })).toBe(
      'denied-can-ask',
    );
    expect(cameraAccessFrom({ status: 'denied', granted: false, canAskAgain: false })).toBe(
      'denied-blocked',
    );
    expect(cameraAccessFrom({ status: 'granted', granted: true, canAskAgain: true })).toBe(
      'granted',
    );
  });
});

describe('useCameraAccess', () => {
  let listener: Listener | null = null;

  beforeEach(() => {
    mockRead.mockReset();
    mockAsk.mockReset();
    mockPermission = null;
    listener = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler as Listener;
      return { remove: jest.fn() };
    });
  });

  it('is not ready before the first answer', async () => {
    const { result } = await renderHook(() => useCameraAccess());
    expect(result.current.ready).toBe(false);
  });

  it('reports the granted state once the system says so', async () => {
    mockPermission = { status: 'granted', granted: true, canAskAgain: true };
    const { result } = await renderHook(() => useCameraAccess());
    expect(result.current).toMatchObject({ access: 'granted', ready: true });
  });

  it('asks the system on request', async () => {
    mockPermission = { status: 'undetermined', granted: false, canAskAgain: true };
    const { result } = await renderHook(() => useCameraAccess());
    await act(() => {
      result.current.request();
    });
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('reads the permission again when the app returns to the foreground', async () => {
    mockPermission = { status: 'denied', granted: false, canAskAgain: false };
    await renderHook(() => useCameraAccess());
    await act(() => {
      listener?.('background');
    });
    expect(mockRead).not.toHaveBeenCalled();
    await act(() => {
      listener?.('active');
    });
    expect(mockRead).toHaveBeenCalledTimes(1);
  });
});

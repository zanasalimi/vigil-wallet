import { useCameraPermissions, type PermissionResponse } from 'expo-camera';
import { useCallback, useEffect } from 'react';
import { AppState } from 'react-native';

export type CameraAccess = 'undetermined' | 'denied-can-ask' | 'denied-blocked' | 'granted';

type Reported = Pick<PermissionResponse, 'granted' | 'canAskAgain'> & { status: string };

/**
 * One reading of the system answer. The system sets `canAskAgain` to false when it will not
 * show the prompt any more (always after an iOS denial, after the second denial on Android),
 * and from then on only the phone's settings can turn the camera on.
 */
export function cameraAccessFrom(reported: Reported | null): CameraAccess {
  if (reported === null) return 'undetermined';
  if (reported.granted) return 'granted';
  if (reported.status === 'undetermined') return 'undetermined';
  return reported.canAskAgain ? 'denied-can-ask' : 'denied-blocked';
}

export interface CameraAccessState {
  access: CameraAccess;
  /** False until the system has answered once, so the first frame never flashes the wrong state. */
  ready: boolean;
  request: () => void;
}

/**
 * The camera permission as the system reports it now. It is read again whenever the app comes
 * back to the foreground, because the user may have changed it in the phone's settings.
 */
export function useCameraAccess(): CameraAccessState {
  const [permission, ask, read] = useCameraPermissions();

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void read();
    });
    return () => {
      subscription.remove();
    };
  }, [read]);

  const request = useCallback(() => {
    void ask();
  }, [ask]);

  return { access: cameraAccessFrom(permission), ready: permission !== null, request };
}

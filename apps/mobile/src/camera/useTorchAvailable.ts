import { CameraView } from 'expo-camera';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Whether to offer the torch. Only the web build can ask the camera module whether a camera exists;
 * the native modules have no such call, so on a phone the toggle stays and the camera itself reports
 * any failure. A failed check keeps the toggle too, because hiding it would be the worse guess.
 */
export function useTorchAvailable(): boolean {
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    let live = true;
    CameraView.isAvailableAsync().then(
      (usable) => {
        if (live) setAvailable(usable);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return available;
}

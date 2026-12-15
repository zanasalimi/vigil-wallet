import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { PermissionState } from '../../components/PermissionState';
import { theme } from '../../theme';
import type { CameraPermission } from '../../pairing/PairingView';

export interface ScanStageProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  onCode: (data: string) => void;
  hint: string;
  /** Shown under the hint, for example where on the other phone to look. */
  note?: string;
}

/** A camera that scans one code, or the plain explanation when the camera is not allowed. */
export function ScanStage({
  permission,
  onRequestPermission,
  renderCamera,
  onCode,
  hint,
  note,
}: ScanStageProps) {
  if (permission !== 'granted') {
    return (
      <PermissionState
        variant={permission === 'denied' ? 'camera-denied' : 'camera-undetermined'}
        onAction={onRequestPermission}
      />
    );
  }
  return (
    <View style={styles.box}>
      <View style={styles.camera}>{renderCamera(onCode)}</View>
      <AppText variant="headline" style={styles.center}>
        {hint}
      </AppText>
      {note === undefined ? null : (
        <AppText variant="callout" color="secondary" style={styles.center}>
          {note}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: theme.space['3'] },
  camera: {
    aspectRatio: 1,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    backgroundColor: theme.color.background['surface-1'],
  },
  center: { textAlign: 'center' },
});

import { useRef } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { PermissionState } from '../../components/PermissionState';
import type { CameraPermission } from '../../pairing/camera';
import { createCollector } from '../../pairing/collector';
import { FrameTextField } from '../../pairing/FrameTextField';
import { theme } from '../../theme';

export interface ScanStageProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  /** Every text part of one frame, once the camera or the pasted text has delivered them all. */
  onParts: (parts: readonly string[]) => void;
  readText: () => Promise<string>;
  hint: string;
  /** Shown under the hint, for example where on the other phone to look. */
  note?: string;
  testID: string;
}

/** A camera that gathers one frame, with a text field beside it for a denied or unaimed camera. */
export function ScanStage({
  permission,
  onRequestPermission,
  renderCamera,
  onParts,
  readText,
  hint,
  note,
  testID,
}: ScanStageProps) {
  const collector = useRef(createCollector()).current;
  const paste = (
    <FrameTextField
      testID={`${testID}-paste`}
      readText={readText}
      onParts={(parts) => {
        collector.reset();
        parts.forEach((part) => {
          const result = collector.add(part);
          if (result.kind === 'complete') onParts(result.parts);
        });
      }}
    />
  );
  if (permission !== 'granted') {
    return (
      <View style={styles.box}>
        <PermissionState
          variant={permission === 'denied' ? 'camera-denied' : 'camera-undetermined'}
          onAction={onRequestPermission}
        />
        {paste}
      </View>
    );
  }
  return (
    <View style={styles.box}>
      <View style={styles.camera}>
        {renderCamera((data) => {
          const result = collector.add(data);
          if (result.kind === 'complete') {
            collector.reset();
            onParts(result.parts);
          }
        })}
      </View>
      <AppText variant="headline" style={styles.center}>
        {hint}
      </AppText>
      {note === undefined ? null : (
        <AppText variant="callout" color="secondary" style={styles.center}>
          {note}
        </AppText>
      )}
      {paste}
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

import { useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CameraAccess } from '../../camera/useCameraAccess';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { PermissionState } from '../../components/PermissionState';
import { scanCopy } from '../../copy/scan';
import { parsePaymentCode } from '../../address/eip681';
import { theme } from '../../theme';

export interface WatchScanStepProps {
  access: CameraAccess;
  /** False until the system has answered once, so the first frame never flashes the wrong state. */
  ready: boolean;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  /** The address read from the code, to be checked like a typed one. */
  onAddress: (address: string) => void;
  onPaste: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
}

/** Reads a plain address or an `ethereum:` payment code; anything else, such as a connection code, is ignored. */
export function addressFromCode(raw: string): string | null {
  const code = parsePaymentCode(raw);
  return code.kind === 'payment' ? code.recipient : null;
}

/** Camera step of the watch flow, with the same permission states as the payment scanner. */
export function WatchScanStep({
  access,
  ready,
  onRequestPermission,
  onOpenSettings,
  onAddress,
  onPaste,
  renderCamera,
}: WatchScanStepProps) {
  const handled = useRef(false);
  if (!ready) return <View style={styles.box} testID="watch-scan-waiting" />;
  if (access !== 'granted') {
    const blocked = access === 'denied-blocked';
    return (
      <View style={styles.box}>
        <PermissionState
          variant={blocked ? 'camera-denied' : 'camera-undetermined'}
          onAction={blocked ? onOpenSettings : onRequestPermission}
          {...(blocked ? { onAlternative: onPaste } : {})}
        />
        {blocked ? null : (
          <Button
            variant="ghost"
            label={scanCopy.pasteInstead}
            onPress={onPaste}
            testID="watch-scan-paste"
          />
        )}
      </View>
    );
  }
  return (
    <View style={styles.box}>
      <View style={styles.camera} testID="watch-scan-camera">
        {renderCamera((data) => {
          if (handled.current) return;
          const address = addressFromCode(data);
          if (address === null) return;
          handled.current = true;
          onAddress(address);
        })}
      </View>
      <AppText variant="callout" color="secondary" style={styles.hint}>
        {scanCopy.hint}
      </AppText>
      <Button
        variant="ghost"
        label={scanCopy.pasteInstead}
        onPress={onPaste}
        testID="watch-scan-paste"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: theme.space['3'] },
  camera: {
    height: theme.size['scan-frame'],
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  },
  hint: { textAlign: 'center' },
});

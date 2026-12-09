import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { liveRegion } from '../components/a11y';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import { createCollector } from './collector';
import type { CameraPermission } from './PairingView';

export interface FrameScanProps {
  title: string;
  permission: CameraPermission;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  /** The live preview; the route supplies the camera so this view stays testable. */
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  /** The text of the clipboard, for a phone whose camera is denied or a user who cannot aim it. */
  readText: () => Promise<string>;
  /** Every part of one frame, in order. */
  onFrame: (parts: string[]) => void;
  testID?: string;
}

/**
 * Collects the text parts of one frame from the camera or the clipboard and hands them over
 * once they are all here. Whether the set is a valid frame is for the core to say.
 */
export function FrameScan(props: FrameScanProps) {
  const { permission, testID = 'frame-scan' } = props;
  const collector = useRef(createCollector()).current;
  const [progress, setProgress] = useState<{ have: number; total: number } | null>(null);

  const feed = (text: string): void => {
    const result = collector.add(text);
    if (result.kind === 'partial') setProgress({ have: result.have, total: result.total });
    if (result.kind === 'complete') {
      collector.reset();
      setProgress(null);
      props.onFrame(result.parts);
    }
  };
  const paste = (
    <Button
      label={copy.pairing.paste}
      variant="secondary"
      width="full"
      onPress={() => {
        void props.readText().then((text) => {
          for (const part of text.split(/\s+/)) feed(part);
        });
      }}
      testID={`${testID}-paste`}
    />
  );

  if (permission !== 'granted') {
    return (
      <View style={styles.denied} testID={testID}>
        {permission === 'denied' ? (
          <EmptyState
            icon="camera"
            title={copy.pairing.cameraDeniedTitle}
            body={copy.pairing.cameraDeniedBody}
            actionLabel={copy.pairing.openSettings}
            onAction={props.onOpenSettings}
          />
        ) : (
          <EmptyState
            icon="camera"
            title={props.title}
            body={copy.pairing.scanHint}
            actionLabel={copy.pairing.cameraAsk}
            onAction={props.onRequestPermission}
          />
        )}
        {paste}
      </View>
    );
  }
  const hint =
    progress === null
      ? copy.pairing.scanHint
      : copy.pairing.scanProgress(progress.have, progress.total);
  return (
    <View style={styles.fill} testID={testID}>
      <View style={styles.camera}>{props.renderCamera(feed)}</View>
      <Announce message={hint} />
      <AppText color="secondary" style={styles.hint} {...liveRegion('polite')}>
        {hint}
      </AppText>
      {paste}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, gap: theme.space['3'] },
  denied: { gap: theme.space['4'] },
  camera: {
    flex: 1,
    flexGrow: 1,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
  },
  hint: { textAlign: 'center' },
});

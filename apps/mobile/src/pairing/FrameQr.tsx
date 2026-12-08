import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { QrCode } from '../components/QrCode';
import { useReducedMotion } from '../components/useReducedMotion';
import { copy } from '../copy/copy';
import { theme } from '../theme';

/** Long enough for a phone camera to lock on to a dense code, short enough to finish in seconds. */
export const partIntervalMs = 1_200;

export interface FrameQrProps {
  /** The text parts the core produced, in order. */
  parts: readonly string[];
  testID?: string;
}

/**
 * One QR code per part, cycling by itself. With reduced motion on, nothing moves on its own:
 * the user steps through the parts with a button instead.
 */
export function FrameQr({ parts, testID = 'frame-qr' }: FrameQrProps) {
  const [index, setIndex] = useState(0);
  const reduced = useReducedMotion();
  const key = parts.join('|');
  const total = parts.length;

  useEffect(() => {
    setIndex(0);
  }, [key]);

  useEffect(() => {
    if (reduced || total < 2) return undefined;
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % total);
    }, partIntervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [reduced, total, key]);

  const shown = Math.min(index, total - 1);
  const value = parts[shown];
  if (value === undefined) return null;
  return (
    <View style={styles.box} testID={testID}>
      <QrCode value={value} label={copy.pairing.qrLabel(shown + 1, total)} />
      {total > 1 ? (
        <>
          <AppText variant="footnote" color="secondary" testID="frame-qr-part">
            {copy.pairing.part(shown + 1, total)}
          </AppText>
          {reduced ? (
            <Button
              label={copy.pairing.nextPart}
              variant="secondary"
              onPress={() => {
                setIndex((current) => (current + 1) % total);
              }}
              testID="frame-qr-next"
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: theme.space['3'] },
});

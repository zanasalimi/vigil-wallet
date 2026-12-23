import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { FrameDots } from '../components/FrameDots';
import { QrCode } from '../components/QrCode';
import { useReducedMotion } from '../components/useReducedMotion';
import { copy } from '../copy/copy';
import { theme } from '../theme';

/** Long enough for a phone camera to lock on to a dense code, short enough to finish in seconds. */
export const partIntervalMs = 1_200;

export interface FrameQrProps {
  /** The text parts the core produced, in order. */
  parts: readonly string[];
  /** Hands the parts, one per line, to the system share sheet. They are public by design. */
  onShare?: (text: string) => void;
  /** Dims the code once it can no longer be used. */
  dimmed?: boolean;
  testID?: string;
}

/**
 * One QR code per part, cycling by itself. It can be paused and stepped by hand, and with
 * reduced motion on nothing moves on its own. The parts can also be shared as text, which is
 * the way in for a screen reader user and for a phone whose camera is denied.
 */
export function FrameQr({ parts, onShare, dimmed = false, testID = 'frame-qr' }: FrameQrProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useReducedMotion();
  const key = parts.join('|');
  const total = parts.length;

  useEffect(() => {
    setIndex(0);
  }, [key]);

  useEffect(() => {
    if (reduced || paused || total < 2) return undefined;
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % total);
    }, partIntervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [reduced, paused, total, key]);

  const shown = Math.min(index, total - 1);
  const value = parts[shown];
  if (value === undefined) return null;
  return (
    <View style={[styles.box, dimmed ? styles.dim : null]} testID={testID}>
      <QrCode value={value} label={copy.pairing.qrLabel(shown + 1, total)} />
      {total > 1 ? (
        <>
          <FrameDots
            total={total}
            mode="showing"
            value={shown}
            label={copy.pairing.part(shown + 1, total)}
            testID="pair-frame-dots"
          />
          <AppText variant="footnote" color="secondary" testID="frame-qr-part">
            {copy.pairing.part(shown + 1, total)}
          </AppText>
          <View style={styles.controls}>
            {reduced ? null : (
              <Button
                label={paused ? copy.pairing.resume : copy.pairing.pause}
                variant="secondary"
                size="md"
                width="auto"
                onPress={() => {
                  setPaused((current) => !current);
                }}
                testID="frame-qr-pause"
              />
            )}
            <Button
              label={copy.pairing.nextPart}
              variant="secondary"
              size="md"
              width="auto"
              onPress={() => {
                setIndex((current) => (current + 1) % total);
              }}
              testID="frame-qr-next"
            />
          </View>
        </>
      ) : null}
      {onShare === undefined ? null : (
        // An auto-width button keeps to the start of its row, so it sits in a centred row of its own.
        <View style={styles.shareRow} testID="frame-qr-share-row">
          <Button
            label={copy.pairing.shareFrames}
            variant="ghost"
            size="md"
            width="auto"
            onPress={() => {
              onShare(parts.join('\n'));
            }}
            testID="frame-qr-share"
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: theme.space['3'] },
  dim: { opacity: theme.opacity.disabled },
  shareRow: { alignSelf: 'center' },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space['2'],
    justifyContent: 'center',
  },
});

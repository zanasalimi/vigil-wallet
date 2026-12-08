import QRCode from 'qrcode';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { theme } from '../theme';

/** Dark modules of the QR code for `text`, row by row. High error correction survives glare. */
export function qrModules(text: string): { size: number; dark: boolean[] } {
  const code = QRCode.create(text, { errorCorrectionLevel: 'Q' });
  return { size: code.modules.size, dark: Array.from(code.modules.data, (value) => value === 1) };
}

const quietModules = 4;

export interface QrCodeProps {
  /** The plain checksummed address, nothing else: no URL, no amount. */
  value: string;
  /** Shown to screen readers; the code itself is not readable by them. */
  label: string;
  testID?: string;
}

/** Black modules on a white card with the quiet zone the format needs. */
export function QrCode({ value, label, testID = 'qr-code' }: QrCodeProps) {
  const { size, dark } = useMemo(() => qrModules(value), [value]);
  const total = size + quietModules * 2;
  const path = useMemo(() => {
    let d = '';
    dark.forEach((on, index) => {
      if (!on) return;
      const x = (index % size) + quietModules;
      const y = Math.floor(index / size) + quietModules;
      d += `M${String(x)} ${String(y)}h1v1h-1z`;
    });
    return d;
  }, [dark, size]);
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={styles.card}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${String(total)} ${String(total)}`}>
        <Path d={path} fill={theme.color.text.inverse} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.text.primary,
    borderRadius: theme.radius.md,
    height: theme.size['qr-code'],
    overflow: 'hidden',
    width: theme.size['qr-code'],
  },
});

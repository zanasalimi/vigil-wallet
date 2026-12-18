import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Odometer } from '../../components/Odometer';
import { QrCode } from '../../components/QrCode';
import { Skeleton } from '../../components/Skeleton';
import { vaultActionCopy } from '../../copy/vaultActions';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { clock } from '../clock';
import type { Locator } from '../locator';

const text = vaultActionCopy.move;

export interface MoveViewProps {
  vaultName: string;
  /** Null while it is being made. */
  locator: Locator | null;
  secondsLeft: number;
  copied: boolean;
  onCopy: (text: string) => void;
  onNewCode: () => void;
  onBack: () => void;
}

/**
 * The code that points a restored wallet at this vault. It holds the chain and the vault's public
 * address, so it can be shown, copied and photographed without handing over any control.
 */
export function MoveView({
  vaultName,
  locator,
  secondsLeft,
  copied,
  onCopy,
  onNewCode,
  onBack,
}: MoveViewProps) {
  const expired = locator !== null && secondsLeft <= 0;
  const groups = locator === null ? [] : locator.code.split(' ');
  return (
    <Screen padded title={text.title} onBack={onBack}>
      <ScreenScroll>
        <View style={styles.block}>
          <AppText variant="title-2" accessibilityRole="header">
            {text.heading(vaultName)}
          </AppText>
          <AppText color="secondary">{text.body}</AppText>
        </View>
        {locator === null ? (
          <View style={styles.qr} testID="move-loading">
            <Skeleton text="headline" ratio={0.5} />
          </View>
        ) : (
          <>
            <View style={[styles.qr, expired ? styles.dim : null]} testID="move-qr">
              <QrCode value={locator.text} label={text.qrLabel} />
            </View>
            <View style={[styles.code, expired ? styles.dim : null]} testID="move-code">
              {groups.map((group) => (
                <AppText key={group} variant="title-1" style={styles.group}>
                  {group}
                </AppText>
              ))}
            </View>
            <View style={styles.expiry}>
              <AppText variant="callout" color="secondary">
                {expired ? text.expired : text.expiresIn}
              </AppText>
              {expired ? null : (
                <Odometer
                  text={clock(secondsLeft)}
                  variant="callout"
                  color="secondary"
                  flash={false}
                />
              )}
            </View>
          </>
        )}
        <Banner variant="warning" title={text.warnTitle} message={text.warnBody} />
        <View style={styles.actions}>
          <Button
            label={copied ? text.copied : text.copy}
            variant="secondary"
            size="md"
            width="fill"
            state={locator === null || expired ? 'disabled' : 'default'}
            onPress={() => {
              if (locator !== null && !expired) onCopy(locator.text);
            }}
          />
          <Button
            label={text.newCode}
            variant={expired ? 'primary' : 'secondary'}
            size="md"
            width="fill"
            state={expired ? 'default' : 'disabled'}
            onPress={onNewCode}
          />
        </View>
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['2'] },
  qr: { alignItems: 'center', marginTop: theme.space['2'] },
  code: { flexDirection: 'row', gap: theme.space['4'], justifyContent: 'center' },
  group: { fontVariant: ['tabular-nums'], letterSpacing: 2 },
  expiry: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['1.5'],
    justifyContent: 'center',
  },
  dim: { opacity: theme.opacity.disabled },
  actions: { flexDirection: 'row', gap: theme.space['3'] },
});

import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button, ButtonRow } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Identicon } from '../../components/Identicon';
import { identiconSizes } from '../../components/metrics';
import { Sheet } from '../../components/Sheet';
import { scanCopy } from '../../copy/scan';
import { theme } from '../../theme';
import { shortAddress } from '../../walletconnect/format';

export interface AddressFoundSheetProps {
  visible: boolean;
  address: string;
  /** The contact's name, or null for an address the user has not sent to. */
  name: string | null;
  copied: boolean;
  onCopy: () => void;
  onSend: () => void;
  onDismiss: () => void;
}

/** What a scanned address is, before anything is sent to it: who it belongs to, if Vigil knows. */
export function AddressFoundSheet({
  visible,
  address,
  name,
  copied,
  onCopy,
  onSend,
  onDismiss,
}: AddressFoundSheetProps) {
  const known = name !== null;
  const subtitle = `${shortAddress(address)} · ${known ? scanCopy.found.known : scanCopy.found.unknown}`;
  return (
    <Sheet
      visible={visible}
      title={scanCopy.found.title}
      onDismiss={onDismiss}
      testID="scan-found-sheet"
      actions={
        <ButtonRow>
          <Button
            label={copied ? scanCopy.found.copied : scanCopy.found.copy}
            variant="secondary"
            size="md"
            icon={
              <Icon name="copy" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            }
            onPress={onCopy}
            testID="scan-found-copy"
          />
          <Button
            label={known ? scanCopy.found.send(name) : scanCopy.found.sendHere}
            variant="primary"
            size="md"
            onPress={onSend}
            testID="scan-found-send"
          />
        </ButtonRow>
      }
    >
      <View
        style={styles.card}
        accessible
        accessibilityLabel={`${name ?? scanCopy.found.newAddress}, ${subtitle}`}
      >
        <Identicon address={address} size={identiconSizes.found} />
        <View style={styles.text}>
          <AppText variant="headline" numberOfLines={1}>
            {name ?? scanCopy.found.newAddress}
          </AppText>
          <AppText variant="subhead" color="secondary">
            {subtitle}
          </AppText>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['2'],
  },
  text: { flex: 1, gap: theme.space['0.5'] },
});

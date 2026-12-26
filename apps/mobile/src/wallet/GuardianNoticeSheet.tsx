import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { sanitizeDappText } from '../walletconnect/sanitize';

export interface GuardianNoticeSheetProps {
  visible: boolean;
  name: string;
  /** Apps that were connected to the wallet were disconnected with it. */
  sessionsEnded?: boolean;
  onDismiss: () => void;
}

/** Said once, when a wallet the phone listed becomes the key that guards a vault and so leaves the list. */
export function GuardianNoticeSheet({
  visible,
  name,
  sessionsEnded = false,
  onDismiss,
}: GuardianNoticeSheetProps) {
  const shown = sanitizeDappText(name, 96);
  return (
    <Sheet
      visible={visible}
      title={walletCopy.guardianNotice.title(shown)}
      onDismiss={onDismiss}
      mustDecide
      testID="guardian-notice-sheet"
      actions={
        <Button
          label={walletCopy.guardianNotice.dismiss}
          onPress={onDismiss}
          testID="guardian-notice-dismiss"
        />
      }
    >
      <View style={styles.body}>
        <AppText color="secondary">{walletCopy.guardianNotice.body}</AppText>
        {sessionsEnded ? (
          <AppText color="secondary">{walletCopy.guardianNotice.sessionsEnded}</AppText>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ body: { gap: theme.space['3'] } });

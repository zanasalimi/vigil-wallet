import { StyleSheet, View } from 'react-native';

import { AppText, Button, Sheet } from '../../components';
import { Monogram } from '../../components/Monogram';
import { theme } from '../../theme';
import { refusalCopy, refusalDismiss } from '../copy';
import type { RefusalInfo } from '../requests';

export interface RefusalSheetProps {
  visible: boolean;
  info: RefusalInfo;
  onDismiss: () => void;
}

/** Tells the user a request was declined and why. There is nothing here to approve. */
export function RefusalSheet({ visible, info, onDismiss }: RefusalSheetProps) {
  const copy = refusalCopy(info.code, info.domain, info.chainId);
  return (
    <Sheet
      visible={visible}
      title={copy.title}
      onDismiss={onDismiss}
      testID="wc-refusal-sheet"
      actions={
        <Button
          label={refusalDismiss}
          variant="primary"
          size="lg"
          onPress={onDismiss}
          testID="wc-close"
        />
      }
    >
      <View style={styles.content}>
        <Monogram name={info.domain} />
        <AppText variant="footnote" color="secondary" testID="wc-refusal-domain">
          {info.domain}
        </AppText>
        <AppText variant="body" color="secondary" style={styles.body}>
          {copy.message}
        </AppText>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', gap: theme.space['3'] },
  body: { textAlign: 'center' },
});

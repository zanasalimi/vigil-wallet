import { View } from 'react-native';

import { AppText, Button, Sheet, UntrustedText } from '../../components';
import { theme } from '../../theme';
import { refusalCopy } from '../copy';
import type { RefusalInfo } from '../requests';

export interface RefusalSheetProps {
  visible: boolean;
  info: RefusalInfo;
  onDismiss: () => void;
}

/** Tells the user a request was declined and why. There is nothing here to approve. */
export function RefusalSheet({ visible, info, onDismiss }: RefusalSheetProps) {
  const copy = refusalCopy(info.code, info.domain, info.method, info.chainId);
  return (
    <Sheet
      visible={visible}
      title={copy.title}
      onDismiss={onDismiss}
      testID="refusal-sheet"
      actions={
        <Button
          label="Got it"
          variant="secondary"
          size="lg"
          onPress={onDismiss}
          testID="refusal-dismiss"
        />
      }
    >
      <View style={{ gap: theme.space['4'] }}>
        <AppText variant="body" color="secondary">
          {copy.message}
        </AppText>
        <UntrustedText origin={info.domain} maxLength={64}>
          {info.method}
        </UntrustedText>
      </View>
    </Sheet>
  );
}

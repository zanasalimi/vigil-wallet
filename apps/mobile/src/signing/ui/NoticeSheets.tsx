import { View } from 'react-native';

import { AppText, Button, Sheet } from '../../components';
import { copy } from '../../copy/copy';
import { theme } from '../../theme';

export function MismatchSheet({
  domain,
  onAnswer,
}: {
  domain: string;
  onAnswer: (choice: 'change' | 'close') => void;
}) {
  return (
    <Sheet
      visible
      title={copy.signing.mismatchTitle}
      onDismiss={() => {
        onAnswer('close');
      }}
      testID="mismatch-sheet"
      actions={
        <View style={{ gap: theme.space['2'] }}>
          <Button
            label={copy.signing.mismatchChange}
            size="lg"
            onPress={() => {
              onAnswer('change');
            }}
            testID="mismatch-change"
          />
          <Button
            label={copy.signing.mismatchClose}
            variant="ghost"
            size="lg"
            onPress={() => {
              onAnswer('close');
            }}
            testID="mismatch-close"
          />
        </View>
      }
    >
      <AppText variant="body" color="secondary">
        {copy.signing.mismatchBody(domain)}
      </AppText>
    </Sheet>
  );
}

export function ChangedSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet
      visible
      title={copy.signing.changedTitle}
      onDismiss={onClose}
      testID="changed-sheet"
      actions={
        <Button
          label={copy.signing.changedClose}
          variant="secondary"
          size="lg"
          onPress={onClose}
          testID="changed-close"
        />
      }
    >
      <AppText variant="body" color="secondary">
        {copy.signing.changedBody}
      </AppText>
    </Sheet>
  );
}

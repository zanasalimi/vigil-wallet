import { AppText, Button, Sheet } from '../../components';
import { copy } from '../../copy/copy';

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

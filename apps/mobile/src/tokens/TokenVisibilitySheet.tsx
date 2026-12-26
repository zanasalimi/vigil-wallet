import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { tokenCopy } from '../copy/home';

export interface TokenVisibilitySheetProps {
  visible: boolean;
  /** `show` for a hidden token, `hide` for one on Home. */
  mode: 'show' | 'hide';
  symbol: string;
  onConfirm: () => void;
  onDismiss: () => void;
}

/** Confirms a change to what Home lists; nothing changes until the primary button is pressed. */
export function TokenVisibilitySheet({
  visible,
  mode,
  symbol,
  onConfirm,
  onDismiss,
}: TokenVisibilitySheetProps) {
  const words = tokenCopy.visibility;
  const showing = mode === 'show';
  return (
    <Sheet
      visible={visible}
      title={showing ? words.showTitle : words.hideTitle}
      onDismiss={onDismiss}
      actions={
        <>
          <Button
            label={showing ? words.showAction : words.hideAction}
            variant={showing ? 'secondary' : 'primary'}
            onPress={onConfirm}
          />
          <Button
            label={showing ? words.keepHidden : words.cancel}
            variant="ghost"
            onPress={onDismiss}
          />
        </>
      }
    >
      <AppText color="secondary">{showing ? words.showBody(symbol) : words.hideBody}</AppText>
    </Sheet>
  );
}

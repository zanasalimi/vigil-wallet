import { AppText } from '../../components/AppText';
import { vaultTabCopy } from '../../copy/vaults';

export interface IosDelayNoteProps {
  /** Under the centred error, the note shares its axis instead of hanging off the left edge. */
  centered?: boolean;
}

/** iPhone has no push yet, so vault screens carry this permanent footnote, plain as the kit sets it. */
export function IosDelayNote({ centered = false }: IosDelayNoteProps) {
  return (
    <AppText
      variant="footnote"
      color="secondary"
      testID="ios-delay-note"
      style={centered ? { textAlign: 'center' } : undefined}
    >
      {vaultTabCopy.iosNote.message}
    </AppText>
  );
}

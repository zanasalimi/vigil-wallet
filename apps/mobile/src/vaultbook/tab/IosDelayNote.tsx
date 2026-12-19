import { AppText } from '../../components/AppText';
import { vaultTabCopy } from '../../copy/vaults';

/** iPhone has no push yet, so vault screens carry this permanent footnote, plain as the kit sets it. */
export function IosDelayNote() {
  return (
    <AppText variant="footnote" color="secondary" testID="ios-delay-note">
      {vaultTabCopy.iosNote.message}
    </AppText>
  );
}

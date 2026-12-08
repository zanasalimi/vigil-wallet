import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { alertsCopy } from '../copy/alerts';
import type { WatchStatus } from './watchStatus';

/**
 * Says whether the server is watching the vault. The warning stays until it is fixed, and the
 * running line shows the age of the registration so a lapse is never a surprise.
 */
export function WatchStatusLine({ status }: { status: WatchStatus | null }) {
  if (status === null) return null;
  if (status.kind === 'inactive') {
    return (
      <Banner
        variant="warning"
        title={alertsCopy.watch.inactiveTitle}
        message={alertsCopy.watch.inactiveBody}
        testID="watch-inactive"
      />
    );
  }
  return (
    <AppText variant="footnote" color="secondary" testID="watch-active">
      {status.ageDays === null ? alertsCopy.watch.active : alertsCopy.watch.renewed(status.ageDays)}
    </AppText>
  );
}

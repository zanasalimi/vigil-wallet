import { presentAlert } from '../../alerts/present';
import type { Alert } from '../../alerts/types';
import { Banner } from '../../components/Banner';
import { alertsCopy } from '../../copy/alerts';

/**
 * The open alert behind the amber "Settings changed" a vault card shows in the list, so the vault's
 * own screen says the same thing and leads to the alert.
 */
export function VaultAlertNotice({
  alert,
  onOpen,
}: {
  alert: Alert;
  onOpen: (key: string) => void;
}) {
  const view = presentAlert(alert, null);
  return (
    <Banner
      variant="warning"
      title={view.title}
      message={view.body}
      actionLabel={alertsCopy.newAlert.view}
      onAction={() => {
        onOpen(alert.key);
      }}
      testID="vault-alert-notice"
    />
  );
}

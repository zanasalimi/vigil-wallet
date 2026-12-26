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
  guarding = false,
}: {
  alert: Alert;
  onOpen: (key: string) => void;
  /** Shown on the guardian phone, which stops a withdrawal itself. */
  guarding?: boolean;
}) {
  const view = presentAlert(alert, null);
  const body =
    guarding && alert.kind === 'vault_withdrawal_queued'
      ? alertsCopy.vault.queuedBodyGuarding
      : view.body;
  return (
    <Banner
      variant="warning"
      title={view.title}
      message={body}
      actionLabel={alertsCopy.newAlert.view}
      onAction={() => {
        onOpen(alert.key);
      }}
      testID="vault-alert-notice"
    />
  );
}

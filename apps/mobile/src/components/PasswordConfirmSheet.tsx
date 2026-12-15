import { useState } from 'react';

import { VigilSecretField } from '../../modules/signer/secretField';
import { theme } from '../theme';
import { AppText } from './AppText';
import { secretFieldHeight } from './metrics';
import { Sheet } from './Sheet';

export interface PasswordConfirmSheetProps {
  visible: boolean;
  title: string;
  body: string;
  wrong: string;
  failed: string;
  /** The native field accepted the password; nothing about it reaches the app. */
  onConfirmed: () => void;
  onDismiss: () => void;
}

/** Asks for the password in the native field before a sensitive change, such as turning biometrics off. */
export function PasswordConfirmSheet({
  visible,
  title,
  body,
  wrong,
  failed,
  onConfirmed,
  onDismiss,
}: PasswordConfirmSheetProps) {
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setError(null);
    onDismiss();
  };
  return (
    <Sheet visible={visible} title={title} onDismiss={close} testID="password-confirm">
      <AppText color="secondary">{body}</AppText>
      <VigilSecretField
        purpose="unlock"
        submitLabel="done"
        style={{ height: secretFieldHeight, marginTop: theme.space['3'] }}
        onResult={(result) => {
          if (result.outcome === 'unlocked') {
            setError(null);
            onConfirmed();
          } else if (result.outcome === 'wrong') setError(wrong);
          else if (result.outcome === 'cancelled') close();
          else setError(failed);
        }}
      />
      {error === null ? null : (
        <AppText variant="subhead" color="secondary" accessibilityLiveRegion="assertive">
          {error}
        </AppText>
      )}
    </Sheet>
  );
}

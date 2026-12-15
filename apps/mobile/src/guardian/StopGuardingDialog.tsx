import { useState } from 'react';

import { Announce } from '../components/Announce';
import { Dialog, type DialogAction } from '../components/Dialog';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { forgetCopy } from '../copy/settings';

export interface StopGuardingDialogProps {
  visible: boolean;
  /** The guardian stops guarding a vault; the owner removes their guardian. */
  role: 'guardian' | 'owner';
  /** The owner's display name, as the guardian sees it. Untrusted text, shown as plain text. */
  name: string;
  offline: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  /** Guardian only: offers to send leftover fee money back, when there is some. */
  onReturnFees?: () => void;
}

/** Neither role's words say anything about erasing this phone. */
export function StopGuardingDialog({
  visible,
  role,
  name,
  offline,
  onConfirm,
  onCancel,
  onReturnFees,
}: StopGuardingDialogProps) {
  const { running, run } = useAsyncAction();
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running, attempt });
  const guardian = role === 'guardian';
  const copy = guardian ? forgetCopy.guardian : forgetCopy.owner;
  const working = running && phase === 'explain' && guardian;
  const stuck = running && (phase === 'stuck' || phase === 'timeout');
  // Waiting longer replaces the fee choice: it is the only next step that is true while a stop is in flight.
  const extra: DialogAction | null = stuck
    ? {
        label: forgetCopy.keepWaiting,
        onPress: () => {
          setAttempt((value) => value + 1);
        },
      }
    : guardian && onReturnFees !== undefined
      ? { label: forgetCopy.guardian.returnFees, onPress: onReturnFees }
      : null;
  const paragraphs = [
    guardian ? forgetCopy.guardian.body(name) : forgetCopy.owner.body,
    guardian && onReturnFees !== undefined ? forgetCopy.guardian.fees : null,
    offline ? forgetCopy.offline : null,
    working ? forgetCopy.guardian.working : null,
    stuck ? forgetCopy.stuck : null,
  ].filter((line): line is string => line !== null);

  return (
    <>
      <Dialog
        visible={visible}
        variant="destructive"
        title={guardian ? forgetCopy.guardian.title(name) : forgetCopy.owner.title}
        body={paragraphs.join('\n\n')}
        confirm={{
          label: copy.confirm,
          onPress: () => {
            void run(onConfirm);
          },
        }}
        confirmState={offline ? 'disabled' : running ? 'loading' : 'default'}
        {...(extra === null ? {} : { extra })}
        cancel={{ label: copy.cancel, onPress: onCancel }}
        testID="stop-guarding"
      />
      <Announce message={working ? forgetCopy.guardian.working : null} />
    </>
  );
}

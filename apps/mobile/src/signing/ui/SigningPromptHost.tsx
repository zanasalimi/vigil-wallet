import { useSyncExternalStore } from 'react';

import { SecureScreen } from '../../shell/SecureScreen';
import { LimitSheet } from './LimitSheet';
import { ChangedSheet } from './NoticeSheets';
import type { PromptBus } from './promptBus';

/** Shows the question the signing service is waiting on, if any. Mounted once at the root. */
export function SigningPromptHost({ bus }: { bus: PromptBus }) {
  const current = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.current(),
    () => bus.current(),
  );
  if (current === null) return null;
  switch (current.kind) {
    case 'limit':
      return (
        <>
          <SecureScreen />
          <LimitSheet question={current.question} onAnswer={current.answer} />
        </>
      );
    case 'changed':
      return <ChangedSheet onClose={current.answer} />;
  }
}

import { useSyncExternalStore } from 'react';

import { Toast } from '../../components/Toast';
import type { DappBus } from './dappBus';
import { ConnectSheet } from './ConnectSheet';
import { RefusalSheet } from './RefusalSheet';
import { WatchAssetSheet } from './WatchAssetSheet';

/** Shows what the WalletConnect manager is waiting on, and its toasts. Mounted once at the root. */
export function DappPromptHost({ bus }: { bus: DappBus }) {
  const current = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.current(),
    () => bus.current(),
  );
  const toast = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.toast(),
    () => bus.toast(),
  );
  return (
    <>
      {current === null ? null : <Card prompt={current} />}
      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          bus.clearToast();
        }}
      />
    </>
  );
}

function Card({ prompt }: { prompt: NonNullable<ReturnType<DappBus['current']>> }) {
  switch (prompt.kind) {
    case 'proposal': {
      // The manager rechecks that this account is one the wallet can sign with.
      const account = prompt.assessment.signingAccounts[0] ?? '';
      return (
        <ConnectSheet
          visible
          assessment={prompt.assessment}
          proposal={prompt.proposal}
          account={account}
          onConnect={() => {
            prompt.answer({ decision: 'approve', account });
          }}
          onConnectAnyway={() => {
            prompt.answer({ decision: 'approve', account });
          }}
          onCancel={() => {
            prompt.answer({ decision: 'cancel' });
          }}
          onClose={() => {
            prompt.answer({ decision: 'cancel' });
          }}
        />
      );
    }
    case 'refusal':
      return <RefusalSheet visible info={prompt.info} onDismiss={prompt.answer} />;
    case 'watch':
      return (
        <WatchAssetSheet
          visible
          prompt={prompt.prompt}
          onAdd={() => {
            prompt.answer('add');
          }}
          onCancel={() => {
            prompt.answer('cancel');
          }}
        />
      );
  }
}

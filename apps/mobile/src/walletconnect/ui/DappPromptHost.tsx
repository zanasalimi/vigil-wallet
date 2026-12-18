import { useSyncExternalStore } from 'react';

import { Toast } from '../../components/Toast';
import { useStore } from '../../store/store';
import { useWallet } from '../../wallet/context';
import type { DappBus } from './dappBus';
import { DappLogo } from './DappLogo';
import { ConnectSheet } from './ConnectSheet';
import { RefusalSheet } from './RefusalSheet';
import { WatchAssetSheet } from './WatchAssetSheet';

/** Shows what the WalletConnect manager is waiting on, and its toasts. Mounted once at the root. */
export function DappPromptHost({ bus, offline = false }: { bus: DappBus; offline?: boolean }) {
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
  const island = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.island(),
    () => bus.island(),
  );
  return (
    <>
      {current === null ? null : <Card prompt={current} offline={offline} />}
      <Toast
        visible={island !== null}
        kind="success"
        message={island?.message ?? ''}
        caption={island?.caption ?? ''}
        trailing={island?.trailing ?? ''}
        logo={island === null ? null : <DappLogo host={island.domain} size="row" />}
        onDismiss={() => {
          bus.clearIsland();
        }}
      />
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

function Card({
  prompt,
  offline,
}: {
  prompt: NonNullable<ReturnType<DappBus['current']>>;
  offline: boolean;
}) {
  switch (prompt.kind) {
    case 'checking':
      return (
        <ConnectSheet
          visible
          assessment={null}
          account=""
          onConnect={() => undefined}
          onCancel={prompt.cancel}
        />
      );
    case 'proposal': {
      // The manager rechecks that this account is one the wallet can sign with.
      const account = prompt.assessment.signingAccounts[0] ?? '';
      return (
        <ConnectSheet
          visible
          assessment={prompt.assessment}
          proposal={prompt.proposal}
          account={account}
          offline={offline}
          onConnect={() => {
            prompt.answer({ decision: 'approve', account });
          }}
          onCancel={() => {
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

/** The prompt host with the device's own connection, so a connect sheet can say it needs one. */
export function ConnectedDappPromptHost({ bus }: { bus: DappBus }) {
  const { connectivity } = useWallet();
  const offline = useStore(connectivity, (value) => value.offline);
  return <DappPromptHost bus={bus} offline={offline} />;
}

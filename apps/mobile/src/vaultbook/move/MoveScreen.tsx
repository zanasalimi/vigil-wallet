import { useEffect, useState } from 'react';

import { EmptyState } from '../../components/EmptyState';
import { vaultTabCopy } from '../../copy/vaults';
import { vaultActionCopy } from '../../copy/vaultActions';
import { Screen } from '../../screens/Screen';
import { displayVaultName } from '../../components/vaultName';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsSnapshot } from '../context';
import { encodeLocator, type Locator } from '../locator';
import { MoveView } from './MoveView';

const secondsOf = (ms: number): number => Math.floor(ms / 1000);

/** Makes the code on arrival and again on request; nothing about it is kept. */
export function MoveScreen({ vaultId, onBack }: { vaultId: string; onBack: () => void }) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const { state, reload } = useVaultsSnapshot();
  const vault =
    state.status === 'ready' ? state.snapshot.owned.find((v) => v.id === vaultId) : undefined;
  const [made, setMade] = useState<Locator | null>(null);
  const [now, setNow] = useState(() => secondsOf(wallet.nowMs()));
  const [copied, setCopied] = useState(false);

  const make = () => {
    if (vault === undefined) return;
    const at = secondsOf(wallet.nowMs());
    const locator = encodeLocator({
      chainId: Number(vault.key.chainId),
      safe: vault.key.safe,
      now: at,
    });
    setMade(locator);
    setNow(at);
    setCopied(false);
  };

  const key = vault?.key.safe;
  useEffect(make, [key]);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(secondsOf(wallet.nowMs()));
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [wallet]);

  if (state.status === 'error') {
    return (
      <Screen title={vaultActionCopy.move.title} onBack={onBack}>
        <EmptyState
          mood="warn"
          title={vaultTabCopy.error}
          body=""
          actionLabel={vaultTabCopy.slow.tryAgain}
          onAction={reload}
        />
      </Screen>
    );
  }
  return (
    <MoveView
      vaultName={vault === undefined ? 'your vault' : displayVaultName(vault.name)}
      locator={made}
      secondsLeft={made === null ? 0 : made.expiresAt - now}
      copied={copied}
      onCopy={(text) => {
        void wallet.platform.copyText(text).then(() => {
          setCopied(true);
        });
      }}
      onNewCode={make}
      onBack={onBack}
    />
  );
}

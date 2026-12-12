import { useWatchStatus } from '../alerts/useAlerts';
import { chainById, nativeInfo } from '../chains/chains';
import { useSecureScreen } from '../shell/useSecureScreen';
import { vaultChainId } from '../vaults/useVault';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { GuardianView } from './GuardianView';
import { useGuardian } from './useGuardian';

export interface GuardianScreenProps {
  account: WalletAccount;
  /** Opens the pairing screen as the joining phone. */
  onPair: () => void;
  /** Opens the screen that co-signs a withdrawal. */
  onRelease: () => void;
  /** Opens the screen that scans the vault code on a phone restored from its words. */
  onRestore: () => void;
}

/** Guardian mode's only screen. The request on it is approved on a screen that blocks capture. */
export function GuardianScreen({ account, onPair, onRelease, onRestore }: GuardianScreenProps) {
  const wallet = useWallet();
  const { state, controller } = useGuardian(account);
  useSecureScreen(wallet.vault);
  const watchStatus = useWatchStatus();
  const native = nativeInfo(chainById(vaultChainId));
  return (
    <GuardianView
      state={state}
      symbol={native.symbol}
      decimals={native.decimals}
      watchStatus={watchStatus}
      onPair={onPair}
      onRelease={onRelease}
      onRefresh={() => {
        void controller.load();
      }}
      onStop={(target) => {
        void controller.stop(target);
      }}
      onDismissNotice={controller.dismissNotice}
      onForget={() => {
        void controller.forget();
      }}
      onRestore={onRestore}
      onLock={() => {
        void wallet.lifecycle.lock();
      }}
    />
  );
}

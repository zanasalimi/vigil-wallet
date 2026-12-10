import { useEffect } from 'react';

import { useWatchStatus } from '../alerts/useAlerts';
import { chainById, nativeInfo } from '../chains/chains';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { balanceKey, isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { useVault, vaultChainId } from '../vaults/useVault';
import { useSettings, useWallet } from '../wallet/context';
import type { CooldownHours } from '../vaults/types';
import type { WalletAccount } from '../wallet/services';
import { VaultView } from './VaultView';

export interface VaultScreenProps {
  account: WalletAccount;
  /** Opens the pairing screen for the chosen delay. */
  onPair: (hours: CooldownHours) => void;
  /** Opens a withdrawal with the guardian. */
  onRelease: () => void;
  /** Opens the replacement of the guardian. */
  onReplace: () => void;
  /** Shows the vault code to a guardian that replaced the old one and has not joined yet. */
  onShowHandover: () => void;
  /** Opens the backup screen. */
  onBackUp: () => void;
  /** Opens the receive screen, for an account with nothing to pay the fee. */
  onReceive: () => void;
}

/** The Vault tab. Everything a vault does goes through one controller shared across visits. */
export function VaultScreen({
  account,
  onPair,
  onRelease,
  onReplace,
  onShowHandover,
  onBackUp,
  onReceive,
}: VaultScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const { state, controller } = useVault(account);
  const paired = useStore(wallet.pairedGuardian, (value) => value);
  const persona = useStore(wallet.persona, (value) => value);
  const watchStatus = useWatchStatus();
  const clearance = useTabBarClearance();
  const created = state.stage.kind === 'ready';
  // The agreement is for one vault. Once it exists the pairing has done its job.
  useEffect(() => {
    if (created) wallet.pairedGuardian.set(null);
  }, [created, wallet.pairedGuardian]);
  const chain = chainById(vaultChainId);
  // A top-up is one more setup reserve, the amount the core already pins for a guardian.
  const topUpWei =
    state.record === null ? 0n : (controller.reserveFor(state.record.config.guardian, 24) ?? 0n);
  const native = nativeInfo(chain);
  const feeBalance = persona.balances[balanceKey(chain.id, account.address)]?.native;
  return (
    <VaultView
      state={state}
      supported={mode === 'testnet'}
      defaultHours={48}
      network={chain.name}
      symbol={native.symbol}
      decimals={native.decimals}
      topUpWei={topUpWei}
      ownAddress={account.address}
      watchStatus={watchStatus}
      bottomClearance={clearance}
      reserveFor={controller.reserveFor}
      onCreate={(input) => {
        void controller.setup(input);
      }}
      onPair={onPair}
      onRelease={onRelease}
      onReplace={onReplace}
      onShowHandover={onShowHandover}
      backedUp={isBackedUp(persona.backup)}
      hasFeeBalance={feeBalance === undefined ? null : feeBalance > 0n}
      onBackUp={onBackUp}
      onReceive={onReceive}
      {...(paired === null ? {} : { paired })}
      onRefresh={() => {
        void controller.refresh();
      }}
      onQueue={(item) => {
        void controller.queue(item);
      }}
      onExecute={(item) => {
        void controller.execute(item);
      }}
      onClearExpired={() => {
        void controller.clearExpired();
      }}
      onTopUp={(amount) => {
        void controller.topUp(amount);
      }}
      onMarkTested={controller.markTested}
      onCopyAddress={(address) => {
        void wallet.platform.copyText(address);
      }}
      onDismissNotice={controller.dismissNotice}
      onReset={controller.reset}
      onRecheck={() => {
        void controller.resume();
      }}
    />
  );
}

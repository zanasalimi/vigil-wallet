import { useEffect } from 'react';

import { chainById, nativeInfo } from '../chains/chains';
import { useTabBarClearance } from '../shell/FloatingTabBar';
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
}

// A fifth of the reserve the setup sends: enough for the guardian to stop a few withdrawals
// even when fees spike, and low enough not to nag after one or two cancels.
const lowGuardianWei = 100_000_000_000_000n;

/** The Vault tab. Everything a vault does goes through one controller shared across visits. */
export function VaultScreen({ account, onPair }: VaultScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const { state, controller } = useVault(account);
  const paired = useStore(wallet.pairedGuardian, (value) => value);
  const clearance = useTabBarClearance();
  const created = state.stage.kind === 'ready';
  // The agreement is for one vault. Once it exists the pairing has done its job.
  useEffect(() => {
    if (created) wallet.pairedGuardian.set(null);
  }, [created, wallet.pairedGuardian]);
  const chain = chainById(vaultChainId);
  const native = nativeInfo(chain);
  return (
    <VaultView
      state={state}
      supported={mode === 'testnet'}
      defaultHours={48}
      network={chain.name}
      symbol={native.symbol}
      decimals={native.decimals}
      lowGuardianWei={lowGuardianWei}
      topUpWei={lowGuardianWei * 5n}
      ownAddress={account.address}
      bottomClearance={clearance}
      reserveFor={controller.reserveFor}
      onCreate={(input) => {
        void controller.setup(input);
      }}
      onPair={onPair}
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

import { chainById, nativeInfo } from '../chains/chains';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { useVault, vaultChainId } from '../vaults/useVault';
import { useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { VaultView } from './VaultView';

export interface VaultScreenProps {
  account: WalletAccount;
}

// A fifth of the reserve the setup sends: enough for the guardian to stop a few withdrawals
// even when fees spike, and low enough not to nag after one or two cancels.
const lowGuardianWei = 100_000_000_000_000n;

/** The Vault tab. Everything a vault does goes through one controller shared across visits. */
export function VaultScreen({ account }: VaultScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const { state, controller } = useVault(account);
  const clearance = useTabBarClearance();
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
    />
  );
}

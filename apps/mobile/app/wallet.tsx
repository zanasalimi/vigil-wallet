import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { announce } from '../src/components/a11y';
import { Toast } from '../src/components/Toast';
import { detailCopy, removeCopy, renameCopy } from '../src/copy/addWallet';
import { withParams } from '../src/nav/routes';
import { useNav } from '../src/nav/useNav';
import { WalletDetailScreen } from '../src/screens/WalletDetailScreen';
import { useConnectedApps } from '../src/walletconnect/useConnectedApps';
import { useStore } from '../src/store/store';
import { useWallet } from '../src/wallet/context';
import { hasPendingSend } from '../src/wallet/removal';
import { RemoveWalletDialog } from '../src/wallet/RemoveWalletDialog';
import { RenameWalletSheet } from '../src/wallet/RenameWalletSheet';
import { useWalletAmounts } from '../src/wallet/useWalletAmounts';
import { useVaultEntries } from '../src/wallet/useHomeSelection';
import { useWallets } from '../src/wallet/useWallets';

export default function WalletRoute() {
  const nav = useNav();
  const services = useWallet();
  const params = useLocalSearchParams<{ id: string }>();
  const { state, refresh } = useWallets();
  const vaults = useVaultEntries();
  const amountOf = useWalletAmounts();
  const { sessions } = useConnectedApps();
  const sent = useStore(services.persona, (data) => data.sent);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const wallets =
    state.status === 'ready' ? state.wallets : state.status === 'unreadable' ? [state.first] : null;
  const wallet = wallets?.find((entry) => String(entry.id) === params.id);
  if (wallets === null || wallet === undefined) {
    // A wallet that is gone, or a list that cannot be read, leaves for Settings, where the banner says why.
    if (state.status !== 'loading') nav.back();
    return null;
  }
  const owned = vaults.find((entry) => entry.owner === wallet.id);
  const vaultName = wallet.ownsVault ? (owned?.name ?? null) : null;
  const apps = sessions.filter((session) => session.walletId === wallet.id).length;
  const total = amountOf(wallet);
  const balance = total.kind === 'ready' || total.kind === 'stale' ? total.text : null;

  return (
    <>
      <WalletDetailScreen
        wallet={wallet}
        wallets={wallets}
        vaultName={vaultName}
        apps={apps}
        onBack={() => {
          nav.back();
        }}
        onCopy={() => {
          services.clipboard.remember(wallet.address);
          void services.platform.copyText(wallet.address).then(() => {
            setToast(detailCopy.copied);
          });
        }}
        onReceive={() => {
          nav.open(withParams('/receive', { wallet: String(wallet.id) }));
        }}
        onRename={() => {
          setRenaming(true);
        }}
        onRemove={() => {
          setRemoving(true);
        }}
        onApps={() => {
          nav.open('/connected-apps');
        }}
      />
      <RenameWalletSheet
        visible={renaming}
        wallet={wallet}
        onClose={() => {
          setRenaming(false);
        }}
        onRenamed={() => {
          setRenaming(false);
          setToast(renameCopy.saved);
          refresh();
        }}
      />
      <RemoveWalletDialog
        visible={removing}
        wallet={wallet}
        balance={balance}
        vaultName={vaultName}
        pendingTransfer={hasPendingSend(sent, wallet.address)}
        sessions={apps}
        onEndSessions={() => services.walletConnect.endSessionsFor(wallet.id)}
        onClose={() => {
          setRemoving(false);
        }}
        onRemoved={() => {
          setRemoving(false);
          announce(removeCopy.removed);
          nav.back();
        }}
      />
      <Toast
        visible={toast !== null}
        kind="success"
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </>
  );
}

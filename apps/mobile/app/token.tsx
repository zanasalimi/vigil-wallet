import { useLocalSearchParams } from 'expo-router';

import { useHomeData } from '../src/home/useHomeData';
import { useVaultHome } from '../src/home/useVaultHome';
import { walletCopy } from '../src/copy/wallets';
import { AccountGate } from '../src/screens/AccountGate';
import { TokenDetailScreen } from '../src/screens/TokenDetailScreen';
import type { WalletAccount } from '../src/wallet/services';
import { useVaultEntries } from '../src/wallet/useHomeSelection';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { useWallet } from '../src/wallet/context';
import { setActiveChain } from '../src/wallet/settings';
import type { Wallet } from '../modules/signer';

function TokenRoute({ account, picked }: { account: WalletAccount; picked: Wallet | null }) {
  const nav = useNav();
  const wallet = useWallet();
  const params = useLocalSearchParams<{ chainId: string; token: string; vault?: string }>();
  const entries = useVaultEntries();
  // A vault's holdings open the same detail, but nothing can be sent from it or received into the wallet.
  const entry = entries.find(
    (candidate) => candidate.vault.safe.toLowerCase() === params.vault?.toLowerCase(),
  );
  const vault = useVaultHome(entry);
  const own = useHomeData(account.address);
  const model = entry === undefined ? own.model : vault.model;
  const row = model.rows
    .concat(model.hidden)
    .find(
      (candidate) =>
        String(candidate.chainId) === params.chainId &&
        (candidate.token ?? 'native').toLowerCase() === params.token.toLowerCase(),
    );
  const blocked =
    entry !== undefined
      ? walletCopy.vaultHome.tokenNote
      : picked?.kind === 'watch'
        ? walletCopy.watchOnlyLine
        : undefined;
  return (
    <TokenDetailScreen
      row={row}
      loading={!model.loaded}
      {...(blocked === undefined ? {} : { blocked })}
      noApprovals={entry !== undefined}
      onBack={() => {
        nav.back();
      }}
      onSend={() => {
        // Send works on the open network, so a token held elsewhere must switch it first.
        if (row !== undefined) {
          const { chainId } = row;
          wallet.settings.set((value) => setActiveChain(value, chainId));
        }
        // The native coin is the send screen's default, so only a token travels as a parameter.
        const token = row?.token ?? null;
        nav.open(token === null ? '/send' : withParams('/send', { token }));
      }}
      onReceive={() => {
        nav.open('/receive');
      }}
      onApprovals={() => {
        nav.goTo('/approvals');
      }}
      onHistory={() => {
        nav.open('/history');
      }}
      onHome={() => {
        nav.goTo('/');
      }}
    />
  );
}

export default function TokenRouteScreen() {
  return (
    <AccountGate>
      {(account, picked) => <TokenRoute account={account} picked={picked} />}
    </AccountGate>
  );
}

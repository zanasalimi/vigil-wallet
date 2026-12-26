import { useLocalSearchParams } from 'expo-router';

import { HandoverScreen } from '../src/vaultbook/handover/HandoverScreen';
import { useNav } from '../src/nav/useNav';
import { useWallet } from '../src/wallet/context';

export default function HandoverRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <HandoverScreen
      vaultId={vault ?? ''}
      onShare={(text) => {
        void wallet.platform.shareText(text);
      }}
      onClose={() => {
        nav.back();
      }}
    />
  );
}

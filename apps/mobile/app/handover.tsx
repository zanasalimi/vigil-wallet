import { useLocalSearchParams, useRouter } from 'expo-router';

import { HandoverScreen } from '../src/vaultbook/handover/HandoverScreen';
import { useWallet } from '../src/wallet/context';

export default function HandoverRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <HandoverScreen
      vaultId={vault ?? ''}
      onShare={(text) => {
        void wallet.platform.shareText(text);
      }}
      onClose={() => {
        router.back();
      }}
    />
  );
}

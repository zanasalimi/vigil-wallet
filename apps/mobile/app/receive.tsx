import { useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { ReceiveScreen } from '../src/screens/ReceiveScreen';

export default function ReceiveRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <ReceiveScreen
          account={account}
          // The backup status comes from the signer module; until it reports one the
          // wallet assumes nothing is backed up and shows the sheet once.
          backedUp={false}
          onBackUp={() => {
            router.back();
          }}
          onBack={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}

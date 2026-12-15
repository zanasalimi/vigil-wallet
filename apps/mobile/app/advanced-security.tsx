import { useRouter } from 'expo-router';

import { AdvancedSecurityScreen } from '../src/screens/AdvancedSecurityScreen';

export default function AdvancedSecurityRoute() {
  const router = useRouter();
  return (
    <AdvancedSecurityScreen
      onBack={() => {
        router.back();
      }}
      onSecondWallet={() => {
        router.push('/second-wallet');
      }}
    />
  );
}

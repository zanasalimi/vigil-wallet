import { useRouter } from 'expo-router';

import { SecondWalletScreen } from '../src/screens/SecondWalletScreen';

export default function SecondWalletRoute() {
  const router = useRouter();
  return (
    <SecondWalletScreen
      onBack={() => {
        router.back();
      }}
    />
  );
}

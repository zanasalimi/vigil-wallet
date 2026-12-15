import { useRouter } from 'expo-router';

import { ChangePasswordScreen } from '../src/screens/ChangePasswordScreen';

export default function ChangePasswordRoute() {
  const router = useRouter();
  return (
    <ChangePasswordScreen
      onBack={() => {
        router.back();
      }}
    />
  );
}

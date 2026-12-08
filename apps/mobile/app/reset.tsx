import { useRouter } from 'expo-router';

import { ResetScreen } from '../src/screens/ResetScreen';

export default function ResetRoute() {
  const router = useRouter();
  return (
    <ResetScreen
      onBack={() => {
        router.back();
      }}
      onBackUp={() => {
        router.replace('/backup');
      }}
    />
  );
}

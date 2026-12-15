import { Stack, useRouter } from 'expo-router';

import { JoinScreen } from '../src/vaultbook/join/JoinScreen';

/** Joining starts here from the Guarding list. No link opens it: scanning or typing is the only way in. */
export default function JoinRoute() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false }} />
      <JoinScreen
        onProceed={(entry) => {
          router.replace({ pathname: '/pair', params: { role: 'guardian', entry } });
        }}
        onClose={() => {
          router.back();
        }}
      />
    </>
  );
}

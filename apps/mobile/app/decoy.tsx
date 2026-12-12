import { useRouter } from 'expo-router';

import { DecoyScreen } from '../src/duress/DecoyScreen';

export default function DecoyRoute() {
  const router = useRouter();
  return (
    <DecoyScreen
      onBack={() => {
        router.back();
      }}
      onSend={(recipient) => {
        router.push({ pathname: '/send', params: { recipient } });
      }}
    />
  );
}

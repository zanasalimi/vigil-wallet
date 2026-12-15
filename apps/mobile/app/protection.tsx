import { useNav } from '../src/nav/useNav';
import { ProtectionScreen } from '../src/screens/ProtectionScreen';

export default function ProtectionRoute() {
  const nav = useNav();
  return (
    <ProtectionScreen
      onBack={() => {
        nav.back();
      }}
    />
  );
}

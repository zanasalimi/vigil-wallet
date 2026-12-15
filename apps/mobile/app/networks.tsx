import { NetworkSettingsScreen } from '../src/screens/NetworkSettingsScreen';
import { useNav } from '../src/nav/useNav';

export default function NetworksRoute() {
  const nav = useNav();
  return (
    <NetworkSettingsScreen
      onBack={() => {
        nav.back();
      }}
    />
  );
}

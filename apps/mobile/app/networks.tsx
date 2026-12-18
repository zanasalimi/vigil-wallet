import { NetworkSettingsScreen } from '../src/screens/NetworkSettingsScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function NetworksRoute() {
  const nav = useNav();
  return (
    <NetworkSettingsScreen
      onBack={() => {
        nav.back();
      }}
      onOpenNetwork={(chainId) => {
        nav.open(withParams('/network', { chainId: String(chainId) }));
      }}
      {...(__DEV__
        ? {
            onVerification: () => {
              nav.open('/verification');
            },
          }
        : {})}
    />
  );
}

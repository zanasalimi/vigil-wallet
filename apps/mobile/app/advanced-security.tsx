import { AdvancedSecurityScreen } from '../src/screens/AdvancedSecurityScreen';
import { useNav } from '../src/nav/useNav';

export default function AdvancedSecurityRoute() {
  const nav = useNav();
  return (
    <AdvancedSecurityScreen
      onBack={() => {
        nav.back();
      }}
      onSecondWallet={() => {
        nav.open('/second-wallet');
      }}
    />
  );
}

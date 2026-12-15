import { RecoveryScreen } from '../src/vaultbook/actions/RecoveryScreen';
import { useNav } from '../src/nav/useNav';

export default function RecoveryRoute() {
  const nav = useNav();
  return (
    <RecoveryScreen
      onFinish={() => {
        nav.back();
      }}
    />
  );
}

import { RecoveryScreen } from '../src/vaultbook/actions/RecoveryScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function RecoveryRoute() {
  const nav = useNav();
  return (
    <RecoveryScreen
      onFinish={() => {
        nav.back();
      }}
      onOpenWallet={(id) => {
        nav.open(withParams('/wallet', { id: String(id) }));
      }}
    />
  );
}

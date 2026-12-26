import { cooldownHandoff } from '../src/pairing/handoff';
import { VaultSetupScreen } from '../src/vaultbook/tab/VaultSetupScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { vaultChainId } from '../src/vaultbook/network';

export default function VaultSetupRoute() {
  const nav = useNav();
  return (
    <VaultSetupScreen
      nav={{
        created: (hours, name) => {
          cooldownHandoff.put(hours);
          nav.replace(withParams('/pair', { role: 'main', name }));
        },
        backUp: () => {
          nav.open('/backup');
        },
        receive: (wallet) => {
          nav.open(
            withParams('/receive', {
              chain: String(vaultChainId),
              ...(wallet === null ? {} : { wallet: String(wallet) }),
            }),
          );
        },
        close: () => {
          nav.back();
        },
      }}
    />
  );
}

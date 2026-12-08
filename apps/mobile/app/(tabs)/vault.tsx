import { AccountGate } from '../../src/screens/AccountGate';
import { VaultScreen } from '../../src/screens/VaultScreen';

export default function VaultRoute() {
  return <AccountGate>{(account) => <VaultScreen account={account} />}</AccountGate>;
}

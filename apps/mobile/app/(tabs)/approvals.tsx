import { AccountGate } from '../../src/screens/AccountGate';
import { ApprovalsScreen } from '../../src/screens/ApprovalsScreen';

export default function ApprovalsRoute() {
  return <AccountGate>{(account) => <ApprovalsScreen account={account} />}</AccountGate>;
}

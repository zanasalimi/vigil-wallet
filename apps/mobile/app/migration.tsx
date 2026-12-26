import { MigrationScreen } from '../src/vaultbook/actions/MigrationScreen';
import { useNav } from '../src/nav/useNav';

export default function MigrationRoute() {
  const nav = useNav();
  return (
    <MigrationScreen
      onBackUpWallet={() => {
        nav.open('/backup');
        return Promise.resolve();
      }}
      onOpen={() => {
        nav.replace('/');
      }}
    />
  );
}

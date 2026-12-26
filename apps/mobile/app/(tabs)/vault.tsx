import { cooldownHandoff } from '../../src/pairing/handoff';
import { VaultTabScreen } from '../../src/vaultbook/tab/VaultTabScreen';
import { useNav } from '../../src/nav/useNav';
import { withParams } from '../../src/nav/routes';

export default function VaultRoute() {
  const nav = useNav();
  return (
    <VaultTabScreen
      nav={{
        create: () => {
          nav.open('/vault-setup');
        },
        openOwned: (id) => {
          nav.open(`/vault/${encodeURIComponent(id)}`);
        },
        openGuarded: (vault) => {
          nav.open(`/guarding/${encodeURIComponent(vault)}`);
        },
        join: () => {
          nav.open('/join');
        },
        guardAgain: () => {
          nav.open('/guardian-restore');
        },
        openNetworks: () => {
          nav.open('/networks');
        },
        withdraw: (vault) => {
          nav.open(withParams('/withdraw', { vault }));
        },
        deposit: (vault) => {
          nav.open(withParams('/receive', { vault }));
        },
        replace: (vault) => {
          nav.open(withParams('/guardian', { vault }));
        },
        handover: (vault) => {
          nav.open(withParams('/handover', { vault }));
        },
        addGuardian: (_vault, hours) => {
          cooldownHandoff.put(hours === 24 ? 24 : 48);
          nav.open(withParams('/pair', { role: 'main' }));
        },
        addExisting: () => {
          nav.open('/add-vault');
        },
        move: (vault) => {
          nav.open(withParams('/move-vault', { vault }));
        },
        receive: () => {
          nav.open('/receive');
        },
      }}
    />
  );
}

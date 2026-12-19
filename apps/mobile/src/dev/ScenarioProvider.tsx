import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Address } from 'viem';

import type { WalletId } from '../signing/signer';
import { currentProtectionSource, setProtectionSource } from '../protection/source';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { kitProtection, withKitScenario } from './scenarioServices';
import { useKitScenario } from './scenarioState';

/**
 * Stands in for the wallet provider while the kit scenario is on. Off, it hands the real
 * services straight through.
 */
export function ScenarioProvider({
  services,
  children,
}: {
  services: WalletServices;
  children: ReactNode;
}) {
  const on = useKitScenario();
  const [account, setAccount] = useState<{ address: Address; walletId: WalletId } | null>(null);

  useEffect(() => {
    let live = true;
    void services.signer.accounts().then((list) => {
      if (live) setAccount(list[0] ?? null);
    });
    return () => {
      live = false;
    };
  }, [services]);

  useEffect(() => {
    if (!on) return undefined;
    const before = currentProtectionSource();
    setProtectionSource(kitProtection(services.nowMs()));
    return () => {
      setProtectionSource(before);
    };
  }, [on, services]);

  const active = useMemo(
    () =>
      on && account !== null
        ? withKitScenario(services, account.address, account.walletId)
        : services,
    [on, account, services],
  );
  return <WalletProvider services={active}>{children}</WalletProvider>;
}

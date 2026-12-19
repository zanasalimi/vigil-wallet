import { useEffect, useMemo, useState } from 'react';

import type { ApprovalRow } from '../approvals/rows';
import { supportedChains } from '../chains/chains';
import type { WalletAccount } from '../wallet/services';
import { useWallet } from '../wallet/context';
import { chainExposureDeps, readExposure } from './exposure';
import { approvalRecordsOf } from './records';
import { headline, rowsForAlert } from './revokePlan';
import type { AtRisk } from './present';
import type { Alert } from './types';

/**
 * What each open hack alert puts at risk, read from the chain once per alert so the list can say
 * "It can move your 2,950 USDC". An alert whose read fails is left out and keeps the plain words.
 */
export function useAtRisk(
  account: WalletAccount,
  alerts: readonly Alert[],
  rows: readonly ApprovalRow[],
): ReadonlyMap<string, AtRisk> {
  const wallet = useWallet();
  const [found, setFound] = useState<ReadonlyMap<string, AtRisk>>(new Map());
  const hacked = useMemo(
    () => alerts.filter((alert) => alert.kind === 'contract_hacked' && alert.role === 'spender'),
    [alerts],
  );
  const signature = hacked
    .map((alert) => `${alert.key}:${String(rowsForAlert(rows, alert).length)}`)
    .join('|');

  useEffect(() => {
    let live = true;
    const run = async () => {
      for (const alert of hacked) {
        const chain = supportedChains.find((item) => item.id === alert.chainId);
        const own = rowsForAlert(rows, alert);
        if (chain === undefined || own.length === 0) continue;
        const read = await readExposure(
          chainExposureDeps(
            wallet.access,
            chain,
            account.address,
            Math.floor(wallet.nowMs() / 1000),
          ),
          approvalRecordsOf(wallet.persona.get(), alert, account.address),
        ).catch(() => null);
        const figure = headline(own, read);
        if (!live || figure === null) continue;
        setFound((previous) => new Map(previous).set(alert.key, figure));
      }
    };
    void run();
    return () => {
      live = false;
    };
  }, [signature, wallet, account.address]);

  return found;
}

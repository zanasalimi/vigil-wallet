import { useEffect, useState } from 'react';

import type { Vault } from '../vault/vault';
import { deviceNoticeFor } from './DeviceStates';

export type DeviceCheck = 'modified' | 'tampered' | 'unknown' | null;

/**
 * The one line Settings keeps about the device check. A clean phone, an unsigned development build
 * and a check that has not run say nothing; only evidence or a failed check does.
 */
export function useDeviceCheck(vault: Pick<Vault, 'deviceIntegrity'>): DeviceCheck {
  const [check, setCheck] = useState<DeviceCheck>(null);
  useEffect(() => {
    const live = { active: true };
    void vault.deviceIntegrity().then((integrity) => {
      if (!live.active) return;
      const kind = deviceNoticeFor(integrity);
      if (kind === 'tampered') setCheck('tampered');
      else if (kind === 'compromised') setCheck('modified');
      else setCheck(integrity.device === 'unknown' ? 'unknown' : null);
    });
    return () => {
      live.active = false;
    };
  }, [vault]);
  return check;
}

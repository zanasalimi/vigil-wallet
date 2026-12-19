import { useEffect, useState } from 'react';

import type { Vault } from '../vault/vault';
import { deviceNoticeFor } from './DeviceStates';

export type DeviceCheck = 'passed' | 'modified' | 'tampered' | 'unknown' | null;

/**
 * What Settings shows about the device check: the result once it has run, and nothing while it is
 * still running. An unsigned development build still passes, since the row is about the phone.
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
      else setCheck(integrity.device === 'unknown' ? 'unknown' : 'passed');
    });
    return () => {
      live.active = false;
    };
  }, [vault]);
  return check;
}

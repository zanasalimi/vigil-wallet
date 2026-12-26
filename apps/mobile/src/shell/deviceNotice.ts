import { useCallback, useEffect, useState } from 'react';

import type { DeviceIntegrity, IntegritySignal } from '../../modules/signer';
import type { Vault } from '../vault/vault';
import { deviceNoticeFor, type DeviceNoticeKind } from './DeviceStates';

const signalOrder: readonly IntegritySignal[] = [
  'su_binary',
  'test_keys',
  'magisk',
  'writable_system',
  'jailbreak_files',
  'jailbreak_schemes',
  'sandbox_write',
  'injected_libraries',
];

/**
 * The reading as a bitmask: the app check first, then the device check, then one bit for each kind
 * of evidence. Only kinds are kept, never where they were found.
 */
export function signalSetOf(integrity: DeviceIntegrity): number {
  let set = 0;
  if (integrity.app === 'tampered') set |= 1;
  if (integrity.device === 'compromised') set |= 2;
  signalOrder.forEach((signal, index) => {
    if (integrity.signals.includes(signal)) set |= 1 << (index + 2);
  });
  return set;
}

/** The install-level place that remembers which signal set the person has already been told about. */
export interface DeviceFacts {
  load(): Promise<number | null>;
  save(set: number): Promise<void>;
}

/**
 * The set lives in the signer's install-level sealed slot, which no persona owns, so both personas
 * on the phone see the same record and the warning shows once per set, not once per password.
 */
export function nativeDeviceFacts(
  vault: Pick<Vault, 'deviceFactsLoad' | 'deviceFactsSave'>,
): DeviceFacts {
  return {
    load: async () => {
      try {
        return await vault.deviceFactsLoad();
      } catch {
        // A slot that cannot be opened counts as never seen, which shows the warning again.
        return null;
      }
    },
    save: (set) => vault.deviceFactsSave(set),
  };
}

export interface DeviceNotice {
  kind: DeviceNoticeKind;
  signals: readonly IntegritySignal[];
}

export interface DeviceGate {
  /** What the permanent banner and the Settings row show, or null on a clean phone. */
  notice: DeviceNotice | null;
  /** True until the person has seen the full-screen warning for this set of signals. */
  interstitial: boolean;
  /** "I understand", or Back: the warning is remembered for this set and the app carries on. */
  dismiss: () => void;
  /** Shows the full-screen warning again, from the lock screen's "Details". */
  reopen: () => void;
  /** Whether the first reading has come back, so a screen can wait for it before showing itself. */
  ready: boolean;
}

/**
 * Reads the device check when the app starts, before the lock or setup screen is drawn. The warning
 * shows once for each set of signals; the permanent form follows. It never gates unlocking or signing.
 */
export function useDeviceGate(
  vault: Pick<Vault, 'deviceIntegrity'>,
  facts: DeviceFacts,
): DeviceGate {
  const [state, setState] = useState<{
    notice: DeviceNotice | null;
    set: number;
    interstitial: boolean;
    ready: boolean;
  }>({ notice: null, set: 0, interstitial: false, ready: false });

  useEffect(() => {
    const live = { active: true };
    void (async () => {
      const integrity = await vault.deviceIntegrity();
      const kind = deviceNoticeFor(integrity);
      const set = signalSetOf(integrity);
      let seen: number | null = null;
      try {
        seen = await facts.load();
      } catch {
        // An unreadable record means the warning shows again, which is the safe direction.
      }
      if (!live.active) return;
      setState({
        notice: kind === null ? null : { kind, signals: integrity.signals },
        set,
        interstitial: kind !== null && seen !== set,
        ready: true,
      });
    })();
    return () => {
      live.active = false;
    };
  }, [vault, facts]);

  const dismiss = useCallback(() => {
    setState((current) => ({ ...current, interstitial: false }));
    void facts.save(state.set).catch(() => undefined);
  }, [facts, state.set]);

  const reopen = useCallback(() => {
    setState((current) => ({ ...current, interstitial: current.notice !== null }));
  }, []);

  return {
    notice: state.notice,
    interstitial: state.interstitial,
    dismiss,
    reopen,
    ready: state.ready,
  };
}

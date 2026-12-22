// What the protection pill and its banner say, keyed by the status the core reports.

import { Platform } from 'react-native';

import type { ProtectionLevel, ProtectionReason } from '../protection/status';

export const protectionCopy = {
  pill: {
    checking: 'Checking...',
    protected: 'Protected',
    limited: 'Limited protection',
    offline: 'Offline',
  } satisfies Record<ProtectionLevel, string>,
  screen: {
    title: 'Protection',
    safe: 'Everything is working',
    safeBody: 'Vigil can reach its alert service and is watching your wallet.',
    limitedBody:
      'Some checks are not working right now. Sending and receiving still work, and risky actions ask for extra care.',
    checkingBody: 'Vigil is checking its connection to the alert service.',
    offlineBody:
      'This phone is offline, so Vigil cannot check for new threats until it reconnects.',
  },
  openSettings: 'Open settings',
  tryAgain: 'Try again',
  details: 'Details',
  checkingNow: 'Checking...',
  reason: (reason: ProtectionReason, network: string, lagMinutes: number | null) => {
    const table: Record<ProtectionReason, { title: string; line: string; action: string } | null> =
      {
        device_modified: {
          title: Platform.OS === 'ios' ? 'Jailbroken phone' : 'Rooted phone',
          line: 'Other apps may see your screen. Keep large amounts elsewhere.',
          action: 'Details',
        },
        integrity_unchecked: {
          title: 'Phone not verified',
          line: "Vigil can't confirm this phone and app are unmodified, so risky actions ask for extra care.",
          action: 'Try again',
        },
        backend_unverified: {
          title: 'Limited protection',
          line: "Answers from the alert service didn't pass Vigil's checks, so Vigil ignores them. Check the backend address in Settings, or update the app.",
          action: 'Open settings',
        },
        backend_unreachable: {
          title: 'Limited protection',
          line: "Vigil's server isn't answering, so transactions can't be checked before you sign. Sends to people you know still work.",
          action: 'Try again',
        },
        simulation_unavailable: {
          title: `Can't check transactions on ${network}`,
          line: `Vigil can't simulate transactions on ${network} right now. Risky actions ask for extra care.`,
          action: 'Try again',
        },
        chain_unreachable: {
          title: `Can't reach ${network}`,
          line: `Balances and checks for ${network} may be out of date.`,
          action: 'Try again',
        },
        watcher_behind: {
          title: 'Alerts may be late',
          line:
            lagMinutes === null
              ? `Monitoring for ${network} is behind.`
              : `Monitoring for ${network} is ${String(lagMinutes)} min behind.`,
          action: 'Try again',
        },
        vault_watch_failed: {
          title: "Vault alerts aren't set up",
          line: "Vigil couldn't register alerts for your vaults.",
          action: 'Try again',
        },
        alerts_off: {
          title: 'Notifications are off',
          line: "Vigil can't tell you about approvals or vault activity.",
          action: 'Open settings',
        },
        no_network: null,
      };
    return table[reason];
  },
} as const;

import {
  chainsForMode,
  defaultChain,
  supportedChains,
  type NetworkMode,
  type SupportedChain,
} from '../chains/chains';

export type AutoLock = 'immediately' | '1m' | '5m' | '15m';

export const autoLockChoices: readonly AutoLock[] = ['immediately', '1m', '5m', '15m'];

const autoLockDelays: Readonly<Record<AutoLock, number>> = {
  immediately: 0,
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
};

export function autoLockDelayMs(choice: AutoLock): number {
  return autoLockDelays[choice];
}

/** Shared by both personas (identical in normal and duress mode). */
export interface WalletSettings {
  mode: NetworkMode;
  activeChainIds: Readonly<Record<NetworkMode, number>>;
  enabledChainIds: readonly number[];
  autoLock: AutoLock;
}

export const defaultSettings: WalletSettings = {
  mode: 'testnet',
  activeChainIds: { testnet: defaultChain('testnet').id, mainnet: defaultChain('mainnet').id },
  enabledChainIds: supportedChains.map((chain) => chain.id),
  autoLock: '1m',
};

export function enabledChains(settings: WalletSettings): SupportedChain[] {
  return chainsForMode(settings.mode).filter((chain) =>
    settings.enabledChainIds.includes(chain.id),
  );
}

export function activeChain(settings: WalletSettings): SupportedChain {
  const wanted = settings.activeChainIds[settings.mode];
  const enabled = enabledChains(settings);
  return enabled.find((chain) => chain.id === wanted) ?? enabled[0] ?? defaultChain(settings.mode);
}

export function setMode(settings: WalletSettings, mode: NetworkMode): WalletSettings {
  return { ...settings, mode };
}

export function setActiveChain(settings: WalletSettings, chainId: number): WalletSettings {
  const chain = supportedChains.find((entry) => entry.id === chainId);
  if (chain === undefined) return settings;
  return { ...settings, activeChainIds: { ...settings.activeChainIds, [chain.mode]: chainId } };
}

export type ToggleResult =
  { ok: true; settings: WalletSettings } | { ok: false; reason: 'keep-one' };

/** A turned-off network is not queried or shown. One network per mode always stays on. */
export function toggleChain(settings: WalletSettings, chainId: number, on: boolean): ToggleResult {
  const chain = supportedChains.find((entry) => entry.id === chainId);
  if (chain === undefined) return { ok: true, settings };
  if (on) {
    return settings.enabledChainIds.includes(chainId)
      ? { ok: true, settings }
      : {
          ok: true,
          settings: { ...settings, enabledChainIds: [...settings.enabledChainIds, chainId] },
        };
  }
  const remaining = chainsForMode(chain.mode).filter(
    (entry) => entry.id !== chainId && settings.enabledChainIds.includes(entry.id),
  );
  if (remaining.length === 0) return { ok: false, reason: 'keep-one' };
  const enabledChainIds = settings.enabledChainIds.filter((id) => id !== chainId);
  const next: WalletSettings = { ...settings, enabledChainIds };
  const first = remaining[0];
  return {
    ok: true,
    settings:
      settings.activeChainIds[chain.mode] === chainId && first !== undefined
        ? { ...next, activeChainIds: { ...next.activeChainIds, [chain.mode]: first.id } }
        : next,
  };
}

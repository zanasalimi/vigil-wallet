import { chainById } from '../chains/chains';
import {
  activeChain,
  autoLockDelayMs,
  defaultSettings,
  enabledChains,
  setActiveChain,
  setMode,
  toggleChain,
} from './settings';

describe('wallet settings', () => {
  it('starts on testnets with Sepolia active and all ten chains on', () => {
    expect(defaultSettings.mode).toBe('testnet');
    expect(activeChain(defaultSettings).id).toBe(11155111);
    expect(enabledChains(defaultSettings).map((chain) => chain.id)).toEqual([
      11155111, 84532, 421614, 11155420, 80002,
    ]);
  });

  it('switches mode and keeps one active chain per mode', () => {
    const mainnet = setMode(defaultSettings, 'mainnet');
    expect(activeChain(mainnet).id).toBe(1);
    expect(enabledChains(mainnet).every((chain) => chain.mode === 'mainnet')).toBe(true);
    expect(activeChain(setMode(mainnet, 'testnet')).id).toBe(11155111);
  });

  it('remembers the active chain of each mode', () => {
    const moved = setActiveChain(defaultSettings, 84532);
    expect(activeChain(moved).id).toBe(84532);
    expect(activeChain(setMode(setMode(moved, 'mainnet'), 'testnet')).id).toBe(84532);
  });

  it('turns a network off and hands the active role to the first one left', () => {
    const result = toggleChain(defaultSettings, 11155111, false);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(enabledChains(result.settings).map((chain) => chain.id)).not.toContain(11155111);
    expect(activeChain(result.settings).id).toBe(84532);
  });

  it('refuses to turn off the last network of a mode', () => {
    let settings = defaultSettings;
    for (const id of [84532, 421614, 11155420, 80002]) {
      const result = toggleChain(settings, id, false);
      if (!result.ok) throw new Error('should be allowed');
      settings = result.settings;
    }
    expect(toggleChain(settings, 11155111, false)).toEqual({ ok: false, reason: 'keep-one' });
  });

  it('ignores an unknown chain id', () => {
    expect(setActiveChain(defaultSettings, 56)).toBe(defaultSettings);
    expect(chainById(11155111).name).toBe('Sepolia');
  });
});

describe('auto-lock setting', () => {
  it('defaults to one minute', () => {
    expect(defaultSettings.autoLock).toBe('1m');
  });

  it('maps each choice to a delay in milliseconds', () => {
    expect(autoLockDelayMs('immediately')).toBe(0);
    expect(autoLockDelayMs('1m')).toBe(60_000);
    expect(autoLockDelayMs('5m')).toBe(300_000);
    expect(autoLockDelayMs('15m')).toBe(900_000);
  });
});

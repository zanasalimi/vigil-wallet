import { balanceKey } from '../store/persona';
import { useStore } from '../store/store';
import {
  useAccounts,
  useActiveChain,
  useEnabledChains,
  useSettings,
  useWallet,
} from '../wallet/context';
import { buildHome } from './model';

/**
 * The wallet's total in dollars as Home last read it, or null when it has no price or no balance
 * yet. It never asks the network, so a page that only needs the figure for a warning stays quiet.
 */
export function useCachedTotal(): string | null {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const active = useActiveChain();
  const accounts = useAccounts();
  const persona = useStore(wallet.persona, (value) => value);
  const prices = useStore(wallet.prices, (value) => value);
  if (accounts.status !== 'ready') return null;
  const model = buildHome({
    mode: settings.mode,
    chains,
    activeChainId: active.id,
    snapshots: Object.fromEntries(
      chains.map((chain) => [
        String(chain.id),
        persona.balances[balanceKey(chain.id, accounts.active.address)],
      ]),
    ),
    discovered: persona.discovered,
    choices: persona.tokenChoices,
    prices,
    nowMs: wallet.nowMs(),
    unreachable: [],
  });
  return model.hero.kind === 'usd' ? model.hero.total : null;
}

import { buildHome, type HomeInput } from '../home/model';
import { formatTokenFixed } from '../money/amount';
import type { AmountView } from './menuRows';

/** A read older than this is shown with its age. */
export const staleAfterMs = 15 * 60_000;
const msPerMinute = 60_000;

/** One wallet's total for its menu row, from the balances this phone already holds. */
export function walletAmount(input: HomeInput): AmountView {
  const model = buildHome(input);
  if (!model.loaded) {
    return input.unreachable.length > 0 ? { kind: 'failed' } : { kind: 'none' };
  }
  // The menu lines amounts up with four places, unlike Home's own balance.
  const unit = model.hero.kind === 'native' ? (model.hero.text.split(' ').pop() ?? '') : '';
  const text =
    model.hero.kind === 'native'
      ? `${formatTokenFixed(input.snapshots[String(input.activeChainId)]?.native ?? 0n, 18)} ${unit}`
      : model.hero.total;
  if (text === null) return { kind: 'none' };
  const age = model.oldestAtMs === null ? 0 : input.nowMs - model.oldestAtMs;
  return age > staleAfterMs
    ? { kind: 'stale', text, minutes: Math.floor(age / msPerMinute) }
    : { kind: 'ready', text };
}

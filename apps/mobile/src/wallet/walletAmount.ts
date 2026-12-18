import { buildHome, type HomeInput } from '../home/model';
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
  const text = model.hero.kind === 'native' ? model.hero.text : model.hero.total;
  if (text === null) return { kind: 'none' };
  const age = model.oldestAtMs === null ? 0 : input.nowMs - model.oldestAtMs;
  return age > staleAfterMs
    ? { kind: 'stale', text, minutes: Math.floor(age / msPerMinute) }
    : { kind: 'ready', text };
}

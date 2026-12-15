import type { Alert } from '../alerts/types';
import { routeForTap, type TapVault } from './route';

const safe = (n: number) => `0x${String(n).padStart(40, '0')}` as const;

function alert(overrides: Partial<Alert>): Alert {
  return {
    key: 'k',
    kind: 'vault_withdrawal_queued',
    level: 'caution',
    chainId: 84532,
    address: safe(1),
    role: 'vault',
    nonce: '1',
    flagId: 'f',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 1,
    lastSeenMs: 10,
    handledAtMs: null,
    expectedUntilMs: null,
    ...overrides,
  } as Alert;
}

const vaults: TapVault[] = [
  { id: 'mine', role: 'owner', safe: safe(1) },
  { id: 'theirs', role: 'guardian', safe: safe(2) },
];

describe('routeForTap', () => {
  it('opens the owned vault for a withdrawal queued on it', () => {
    expect(routeForTap([alert({})], vaults)).toBe('/vault/mine');
  });

  it('opens the guarded vault for a withdrawal queued on one this phone guards', () => {
    expect(routeForTap([alert({ address: safe(2) })], vaults)).toBe('/guarding/theirs');
  });

  it('compares addresses without regard to case', () => {
    const upper = `0x${'AB'.repeat(20)}` as const;
    const lower = upper.toLowerCase() as `0x${string}`;
    expect(
      routeForTap([alert({ address: upper })], [{ id: 'x', role: 'guardian', safe: lower }]),
    ).toBe('/guarding/x');
  });

  it('takes the newest open vault event', () => {
    const older = alert({ address: safe(1), lastSeenMs: 5 });
    const newer = alert({ address: safe(2), lastSeenMs: 50 });
    expect(routeForTap([older, newer], vaults)).toBe('/guarding/theirs');
  });

  it('ignores a handled event', () => {
    expect(routeForTap([alert({ state: 'acknowledged' })], vaults)).toBe('/alerts');
  });

  it('lands on the alerts list when nothing matches, with no message', () => {
    expect(routeForTap([], vaults)).toBe('/alerts');
    expect(routeForTap([alert({ address: safe(9) })], vaults)).toBe('/alerts');
  });

  it('leaves a newer alert about something else to the alerts list', () => {
    const vaultEvent = alert({ lastSeenMs: 5 });
    const other = alert({
      role: 'spender',
      kind: 'contract_hacked',
      lastSeenMs: 50,
    } as Partial<Alert>);
    expect(routeForTap([vaultEvent, other], vaults)).toBe('/alerts');
  });
});

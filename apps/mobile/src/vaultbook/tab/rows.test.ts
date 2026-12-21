import { vaultSummary } from '../../../test/fakes/vaultsService';
import { guardedRow, ownedRow } from './rows';

const now = 10_000;
const hour = 3600;

describe('guardedRow', () => {
  it('says all quiet with a word beside the icon, not a colour', () => {
    const row = guardedRow(vaultSummary({ role: 'guardian', name: "Ana's vault" }));
    expect(row.status).toBe('All quiet');
    expect(row.statusWord).toBe('Quiet');
    expect(row.waiting).toBe(0);
  });

  it('counts waiting withdrawals', () => {
    const queue = [
      { nonce: 1n, value: 1n, to: '0xa', readyAt: now + hour },
      { nonce: 2n, value: 1n, to: '0xa', readyAt: now + 2 * hour },
    ];
    const row = guardedRow(vaultSummary({ role: 'guardian', status: 'waiting', queue }));
    expect(row.status).toBe('2 waiting');
    expect(row.waiting).toBe(2);
  });

  it.each([
    ['waiting-to-join', 'Waiting to join'],
    ['not-reachable', 'Not reachable'],
    ['replaced', 'Replaced'],
    ['mismatch', "Doesn't match"],
  ] as const)('reads %s', (status, text) => {
    expect(guardedRow(vaultSummary({ role: 'guardian', status })).status).toBe(text);
  });
});

describe('ownedRow', () => {
  it('names the guardian', () => {
    expect(ownedRow(vaultSummary({ peerName: 'Sam' }), now).status).toBe('Guarded by Sam');
  });

  it('says there is no guardian yet', () => {
    expect(ownedRow(vaultSummary({ status: 'no-guardian' }), now).status).toBe('No guardian yet');
  });

  it('adds the soonest waiting withdrawal', () => {
    const queue = [{ nonce: 1n, value: 1n, to: '0xa', readyAt: now + 31 * hour }];
    const row = ownedRow(vaultSummary({ status: 'waiting', queue }), now);
    expect(row.status).toBe('1 waiting · 31h left');
    expect(row.waiting).toBe(1);
  });
});

describe('guarded by a guardian with no name', () => {
  it('keeps the sentence in lower case', () => {
    expect(ownedRow(vaultSummary({ peerName: 'Your guardian' }), now).status).toBe(
      'Guarded by your guardian',
    );
  });
});

describe('a vault with an open alert', () => {
  it('never reads Quiet in the Guarding list', () => {
    const row = guardedRow(vaultSummary({ role: 'guardian' }), true);
    expect(row.status).toBe('Settings changed');
    expect(row.statusWord).toBe('Check');
    expect(row.statusIcon).toBe('alert');
  });

  it('never reads Guarded by in My vaults, and keeps the waiting count', () => {
    expect(ownedRow(vaultSummary(), now, true).status).toBe('Settings changed');
    const queue = [{ nonce: 1n, value: 1n, to: '0xa', readyAt: now + hour }];
    const row = ownedRow(vaultSummary({ status: 'waiting', queue }), now, true);
    expect(row).toMatchObject({ status: 'Settings changed', waiting: 1 });
  });

  it('leaves a mismatch or a replaced vault with its own, stronger words', () => {
    expect(ownedRow(vaultSummary({ status: 'mismatch' }), now, true).status).not.toBe(
      'Settings changed',
    );
    expect(guardedRow(vaultSummary({ status: 'replaced' }), true).status).toBe('Replaced');
  });
});

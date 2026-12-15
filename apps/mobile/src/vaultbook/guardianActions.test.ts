import type { Hex } from 'viem';

import type { GuardianTxResult } from '../../modules/signer';
import {
  adapterDeps,
  adapterReader,
  bookOf,
  guardianBook,
  ownerBook,
  pairingA,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { testAccount } from '../../test/fakes/services';
import { fakeSigner } from '../../test/fakes/signer';
import type { AdapterDeps } from './deps';
import { createGuardianActions } from './guardianActions';

jest.mock('../send/broadcast', () => ({ broadcastTransaction: jest.fn() }));
jest.mock('../vaults/chainRead', () => ({
  ...jest.requireActual<object>('../vaults/chainRead'),
  awaitReceipt: jest.fn(),
}));
import { broadcastTransaction } from '../send/broadcast';
import { awaitReceipt } from '../vaults/chainRead';

const broadcast = jest.mocked(broadcastTransaction);
const receipt = jest.mocked(awaitReceipt);

const word = (n: bigint): Hex => `0x${n.toString(16).padStart(64, '0')}`;
const accounts = [
  { signer: { kind: 'derived' as const, index: 0 }, address: testAccount.address },
  { signer: { kind: 'derived' as const, index: 1 }, address: testAccount.address },
];

function setup(
  options: {
    tx?: bigint;
    queue?: bigint;
    reserved?: number[];
    balance?: bigint;
    book?: typeof guardianBook;
  } = {},
) {
  const calls: string[] = [];
  const answers: Record<string, Hex> = {
    '0x01': word(options.tx ?? 2n),
    '0x02': word(options.queue ?? 5n),
  };
  const reader = (url: string) =>
    adapterReader(url, {
      call: (_to, data) => Promise.resolve(answers[data] ?? '0x'),
      balance: () => Promise.resolve(options.balance ?? 10n ** 18n),
    });
  const deps: AdapterDeps = adapterDeps({
    book: options.book ?? guardianBook,
    readers: [reader('a'), reader('b')],
    vault: {
      reservedAccounts: () => Promise.resolve(options.reserved ?? []),
      guardianCancelReads: () =>
        Promise.resolve({
          status: 'ok',
          reads: [
            { to: safeA, data: '01' },
            { to: safeA, data: '02' },
          ],
        }),
      pairForget: () => {
        calls.push('forget');
        return Promise.resolve({ status: 'forgotten' });
      },
    },
    deps: { signer: fakeSigner({ kind: 'unavailable' }, accounts) },
  });
  const changed = jest.fn();
  return { deps, calls, changed, actions: createGuardianActions(deps, { changed }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  receipt.mockResolvedValue({ kind: 'success', blockNumber: 1n });
  broadcast.mockResolvedValue({ ok: true, hash: '0xabc' });
});

describe('stop', () => {
  it('stops one withdrawal by moving the counter just past it', async () => {
    const { deps, actions, changed } = setup();
    const cancels: string[] = [];
    deps.vault.guardianCancel = (_c, _s, newTxNonce, reads, fee) => {
      cancels.push(`${newTxNonce}:${reads.join(',')}:${fee.gasLimit}`);
      return Promise.resolve({ status: 'signed', signedTx: 'f8aa' });
    };
    const steps: string[] = [];
    const result = await actions.stop({ vaultId: pairingA, target: { nonce: 3n } }, (step) =>
      steps.push(step),
    );
    expect(result).toEqual({ ok: true, value: undefined });
    expect(cancels).toEqual([`4:${word(2n)},${word(5n)}:150000`]);
    expect(steps).toEqual(['adding-fees', 'signing', 'sending']);
    expect(broadcast.mock.calls[0]?.[2]).toBe('0xf8aa');
    expect(changed).toHaveBeenCalled();
  });

  it('stops every waiting withdrawal up to the queue head', async () => {
    const { deps, actions } = setup();
    const nonces: string[] = [];
    deps.vault.guardianCancel = (_c, _s, newTxNonce) => {
      nonces.push(newTxNonce);
      return Promise.resolve({ status: 'signed', signedTx: '0xf8' });
    };
    await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn());
    expect(nonces).toEqual(['5']);
  });

  it('reads again once when the counters moved and gives up after the second time', async () => {
    const { deps, actions } = setup();
    let asked = 0;
    deps.vault.guardianCancel = () => {
      asked += 1;
      return Promise.resolve<GuardianTxResult>(
        asked === 1 ? { status: 'stale' } : { status: 'signed', signedTx: 'f8' },
      );
    };
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: true,
      value: undefined,
    });
    expect(asked).toBe(2);
    asked = -5;
    deps.vault.guardianCancel = () => Promise.resolve({ status: 'stale' });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'unknown',
    });
  });

  it('says the withdrawal already ran when it is behind the counter', async () => {
    const { actions } = setup({ tx: 4n });
    expect(await actions.stop({ vaultId: pairingA, target: { nonce: 3n } }, jest.fn())).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('does not sign when the guardian key cannot pay for the stop', async () => {
    const { deps, actions } = setup({ balance: 1n });
    const sign = jest.fn();
    deps.vault.guardianCancel = sign;
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'short-of-fee',
    });
    expect(sign).not.toHaveBeenCalled();
  });

  it('fails closed when the two sources disagree about the counters', async () => {
    const { deps } = setup();
    const odd = adapterReader('c', { call: () => Promise.resolve(word(9n)) });
    const even = adapterReader('d', { call: () => Promise.resolve(word(8n)) });
    const split = { ...deps, access: { ...deps.access, signingPair: () => [odd, even] as const } };
    expect(
      await createGuardianActions(split, { changed: jest.fn() }).stop(
        { vaultId: pairingA, target: 'all' },
        jest.fn(),
      ),
    ).toEqual({ ok: false, reason: 'offline' });
  });

  it('maps a refusal at the signing sheet and a failed send', async () => {
    const { deps, actions } = setup();
    deps.vault.guardianCancel = () => Promise.resolve({ status: 'rejected' });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'rejected',
    });
    deps.vault.guardianCancel = () => Promise.resolve({ status: 'signed', signedTx: 'f8' });
    broadcast.mockResolvedValue({ ok: false, reason: 'unreachable' });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  it('reports a stop that was mined and reverted, and one never seen mined', async () => {
    const { deps, actions } = setup();
    deps.vault.guardianCancel = () => Promise.resolve({ status: 'signed', signedTx: 'f8' });
    receipt.mockResolvedValue({ kind: 'reverted' });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'unknown',
    });
    receipt.mockResolvedValue({ kind: 'pending' });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'timeout',
    });
  });

  it('is not offered on a vault this phone owns', async () => {
    const { actions } = setup({ book: ownerBook });
    expect(await actions.stop({ vaultId: pairingA, target: 'all' }, jest.fn())).toEqual({
      ok: false,
      reason: 'not-paired',
    });
  });
});

describe('stopGuarding', () => {
  it('sweeps the guardian key to a wallet account, then forgets the vault', async () => {
    const { deps, actions, calls } = setup({ reserved: [0] });
    const sweeps: string[] = [];
    deps.vault.guardianSweep = (_c, _s, to, balance) => {
      sweeps.push(`${String(to)}:${balance}`);
      return Promise.resolve({ status: 'signed', signedTx: 'f8' });
    };
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: true, value: undefined });
    // Account 0 is held back while the old guardian key lives there.
    expect(sweeps).toEqual([`1:${(10n ** 18n).toString()}`]);
    expect(calls).toEqual(['forget']);
  });

  it('forgets without a sweep when the key holds nothing worth moving', async () => {
    const { deps, actions, calls } = setup({ balance: 0n });
    const sweep = jest.fn();
    deps.vault.guardianSweep = sweep;
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: true, value: undefined });
    expect(sweep).not.toHaveBeenCalled();
    expect(calls).toEqual(['forget']);
  });

  it('keeps the vault when the sweep is declined', async () => {
    const { deps, actions, calls } = setup();
    deps.vault.guardianSweep = () => Promise.resolve({ status: 'rejected' });
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: false, reason: 'rejected' });
    expect(calls).toEqual([]);
  });

  it('keeps the vault when the person declines the native dialog', async () => {
    const { deps, actions } = setup({ balance: 0n });
    deps.vault.pairForget = () => Promise.resolve({ status: 'declined' });
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: false, reason: 'rejected' });
  });

  it('removes a vault another guardian took over', async () => {
    const book = bookOf(
      [pairingOf({ role: 'guardian' })],
      [vaultOf({ role: 'guardian', state: { kind: 'inactive', successor: safeA } })],
    );
    const { actions, calls } = setup({ balance: 0n, book });
    expect(await actions.removeReplaced(pairingA)).toEqual({ ok: true, value: undefined });
    expect(calls).toEqual(['forget']);
    // A plain stop never works on a vault that was handed over.
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: false, reason: 'not-paired' });
  });

  it('returns the leftover fees without leaving', async () => {
    const { deps, actions, calls } = setup();
    deps.vault.guardianSweep = () => Promise.resolve({ status: 'signed', signedTx: 'f8' });
    expect(await actions.returnLeftover(pairingA)).toEqual({ ok: true, value: undefined });
    expect(calls).toEqual([]);
  });
});

describe('release requests', () => {
  const read = {
    status: 'read' as const,
    chainId: '84532',
    safeTx: {
      safe: safeA,
      to: '0x00000000000000000000000000000000000000f1',
      value: '7',
      data: '',
      operation: 'call' as const,
      nonce: '3',
    },
    hash: 'aa',
    expiresAt: String(1_800_000_000 + 100),
  };

  it('shows who asked, from which vault and for how much', async () => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () => Promise.resolve(read);
    const result = await actions.verifyReleaseRequest(['vgp1:1/1:AAAA']);
    expect(result).toEqual({
      ok: true,
      value: {
        ownerName: 'Sam phone',
        vaultName: 'Savings',
        value: 7n,
        to: '0x00000000000000000000000000000000000000f1',
        expiresAt: 1_800_000_100,
      },
    });
  });

  it('approves the request it showed, and only once', async () => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () => Promise.resolve(read);
    const approvals: (string | null)[] = [];
    deps.vault.pairReleaseApprove = (chain, safe, replacement) => {
      approvals.push(`${chain}:${safe}:${JSON.stringify(replacement)}`);
      return Promise.resolve({ status: 'approved', parts: ['vgp1:1/1:CCCC'] });
    };
    await actions.verifyReleaseRequest(['x']);
    expect(await actions.approveRelease()).toEqual({ ok: true, value: ['vgp1:1/1:CCCC'] });
    expect(approvals).toEqual([`84532:${safeA}:null`]);
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'expired' });
  });

  it('forgets a request that was declined', async () => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () => Promise.resolve(read);
    await actions.verifyReleaseRequest(['x']);
    actions.declineRelease();
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'expired' });
  });

  it.each([
    [{ ...read, safeTx: { ...read.safeTx, operation: 'delegate_call' as const } }, 'invalid'],
    [{ ...read, safeTx: { ...read.safeTx, data: 'a9059cbb' } }, 'invalid'],
    [{ ...read, expiresAt: '1' }, 'expired'],
    [{ ...read, chainId: '1' }, 'no-matching-key'],
  ])('refuses %#', async (request, reason) => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () => Promise.resolve(request);
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({ ok: false, reason });
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'expired' });
  });

  it('passes on the signer refusing the frame', async () => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () =>
      Promise.resolve({ status: 'failed', reason: 'no_matching_key' });
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'no-matching-key',
    });
  });

  it.each([
    [{ status: 'rejected' as const }, 'rejected'],
    [{ status: 'blocked' as const, reasons: [] }, 'rejected'],
    [{ status: 'stale' as const }, 'expired'],
  ])('maps the approval %p to %s', async (answer, reason) => {
    const { deps, actions } = setup();
    deps.vault.pairReleaseRead = () => Promise.resolve(read);
    deps.vault.pairReleaseApprove = () => Promise.resolve(answer);
    await actions.verifyReleaseRequest(['x']);
    expect(await actions.approveRelease()).toEqual({ ok: false, reason });
  });
});

describe('handoverCode', () => {
  it('shows the signer frame that moves the vault, for ten minutes', async () => {
    const { deps, actions } = setup({ book: ownerBook });
    deps.vault.pairMove = () =>
      Promise.resolve({ status: 'ok', parts: ['vgp1:1/2:AA', 'vgp1:2/2:BB'] });
    expect(await actions.handoverCode(pairingA)).toEqual({
      ok: true,
      value: { parts: ['vgp1:1/2:AA', 'vgp1:2/2:BB'], expiresAt: 1_800_000_600 },
    });
  });

  it('asks the signer for the vault code of a vault it guards, not for a move', async () => {
    const { deps, actions } = setup();
    deps.vault.pairMove = () => Promise.reject(new Error('a guardian never hands a vault on'));
    deps.vault.pairVaultCode = () => Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:CC'] });
    expect(await actions.handoverCode(pairingA)).toEqual({
      ok: true,
      value: { parts: ['vgp1:1/1:CC'], expiresAt: 1_800_000_600 },
    });
  });

  it('passes the signer\'s refusal of a vault code on', async () => {
    const { deps, actions } = setup();
    deps.vault.pairVaultCode = () => Promise.resolve({ status: 'failed', reason: 'internal' });
    expect(await actions.handoverCode(pairingA)).toEqual({ ok: false, reason: 'unknown' });
  });

  it('is only for a vault this phone holds', async () => {
    const { actions } = setup({ book: { pairings: [], vaults: [], successors: [] } });
    expect(await actions.handoverCode(pairingA)).toEqual({ ok: false, reason: 'not-paired' });
  });
});

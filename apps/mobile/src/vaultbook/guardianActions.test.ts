import { getAddress, type Hex } from 'viem';

import { signerAccount } from '../../test/fakes/wallets';
import type { GuardianTxResult } from '../../modules/signer';
import type { ChainReader } from '../rpc/reader';
import {
  adapterDeps,
  adapterReader,
  bookOf,
  delayA,
  guardianBook,
  guardianKey,
  ownerBook,
  ownerKey,
  pairingA,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { testAccount } from '../../test/fakes/services';
import { fakeSigner } from '../../test/fakes/signer';
import type { AdapterDeps } from './deps';
import { vaultChain } from './chain';
import { createGuardianActions } from './guardianActions';

jest.mock('../send/broadcast', () => ({ broadcastTransaction: jest.fn() }));
jest.mock('../vaults/chainRead', () => ({
  ...jest.requireActual<object>('../vaults/chainRead'),
  awaitReceipt: jest.fn(),
  readSafeNonce: jest.fn(),
  readHasCode: jest.fn(),
}));
jest.mock('../vaults/recovery', () => ({ readSafeLists: jest.fn() }));
import { broadcastTransaction } from '../send/broadcast';
import { awaitReceipt, readHasCode, readSafeNonce } from '../vaults/chainRead';
import { readSafeLists } from '../vaults/recovery';

const broadcast = jest.mocked(broadcastTransaction);
const receipt = jest.mocked(awaitReceipt);
const nonceOf = jest.mocked(readSafeNonce);
const codeAt = jest.mocked(readHasCode);
const listsOf = jest.mocked(readSafeLists);

const word = (n: bigint): Hex => `0x${n.toString(16).padStart(64, '0')}`;
const accounts = [signerAccount(1, testAccount.address)];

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

  it('prices the stop on another pair of sources when one turns the read away', async () => {
    const { deps } = setup();
    deps.vault.guardianCancel = () => Promise.resolve({ status: 'signed', signedTx: 'f8' });
    const access = deps.access;
    // Like the pool, a source that turned a read away is rested and the next pair leaves it out.
    let rested = false;
    const limit = (reader: ChainReader): ChainReader => ({
      ...reader,
      balance: () => {
        rested = true;
        return Promise.reject(new Error('429'));
      },
    });
    const flaky = {
      ...deps,
      access: {
        ...access,
        signingPair: (...args: Parameters<typeof access.signingPair>) => {
          const pair = access.signingPair(...args);
          return rested || pair === null ? pair : ([pair[0], limit(pair[1])] as const);
        },
      },
    };
    expect(
      await createGuardianActions(flaky, { changed: jest.fn() }).stop(
        { vaultId: pairingA, target: 'all' },
        jest.fn(),
      ),
    ).toEqual({ ok: true, value: undefined });
  });

  it.each([
    ['nonce', { transactionCount: () => Promise.resolve(9) }],
    ['tip', { priorityFee: () => Promise.resolve(0n) }],
  ])('signs nothing and says why when the sources disagree on the %s', async (_name, odd) => {
    const { deps } = setup();
    const pair = deps.access.signingPair(vaultChain());
    if (pair === null) throw new Error('no pair');
    const split = {
      ...deps,
      access: {
        ...deps.access,
        signingPair: () => [pair[0], { ...pair[1], ...odd }] as const,
      },
    };
    const cancel = jest.fn();
    split.vault.guardianCancel = cancel;
    expect(
      await createGuardianActions(split, { changed: jest.fn() }).stop(
        { vaultId: pairingA, target: 'all' },
        jest.fn(),
      ),
    ).toEqual({ ok: false, reason: 'sources-disagree' });
    expect(cancel).not.toHaveBeenCalled();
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
    // The signer lists no wallet for the account held back while the old guardian key lives there.
    expect(sweeps).toEqual([`1:${(10n ** 18n).toString()}`]);
    expect(calls).toEqual(['forget']);
  });

  it('leaves room for the layer-one data fee the node adds on an OP Stack chain', async () => {
    const { deps, actions } = setup();
    const withL1 = (url: string) => adapterReader(url, { l1Fee: () => Promise.resolve(1000n) });
    deps.access = adapterDeps({ readers: [withL1('a'), withL1('b')] }).access;
    const sweeps: string[] = [];
    deps.vault.guardianSweep = (_c, _s, _to, balance) => {
      sweeps.push(balance);
      return Promise.resolve({ status: 'signed', signedTx: 'f8' });
    };
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: true, value: undefined });
    // The estimate carries the same quarter margin a send does.
    expect(sweeps).toEqual([(10n ** 18n - 1250n).toString()]);
  });

  it('takes the lower layer-one fee when the two sources differ, or the one that answered', async () => {
    const { deps, actions } = setup();
    const reading = (url: string, fee: () => Promise<bigint>) => adapterReader(url, { l1Fee: fee });
    deps.access = adapterDeps({
      readers: [
        reading('a', () => Promise.resolve(10n ** 15n)),
        reading('b', () => Promise.reject(new Error('timeout'))),
      ],
    }).access;
    const sweeps: string[] = [];
    deps.vault.guardianSweep = (_c, _s, _to, balance) => {
      sweeps.push(balance);
      return Promise.resolve({ status: 'signed', signedTx: 'f8' });
    };
    await actions.stopGuarding(pairingA);
    deps.access = adapterDeps({
      readers: [
        reading('a', () => Promise.resolve(10n ** 15n)),
        reading('b', () => Promise.resolve(1000n)),
      ],
    }).access;
    await actions.stopGuarding(pairingA);
    expect(sweeps).toEqual([
      (10n ** 18n - 125n * 10n ** 13n).toString(),
      (10n ** 18n - 1250n).toString(),
    ]);
  });

  it('keeps the vault when the layer-one fee would take all that the key holds', async () => {
    const { deps, actions, calls } = setup();
    const greedy = (url: string) =>
      adapterReader(url, { l1Fee: () => Promise.resolve(10n ** 18n) });
    deps.access = adapterDeps({ readers: [greedy('a'), greedy('b')] }).access;
    const sweep = jest.fn();
    deps.vault.guardianSweep = sweep;
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: false, reason: 'unknown' });
    expect(sweep).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('keeps the vault when the layer-one fee cannot be read', async () => {
    const { deps, actions, calls } = setup();
    const failing = (url: string) =>
      adapterReader(url, { l1Fee: () => Promise.reject(new Error('timeout')) });
    deps.access = adapterDeps({ readers: [failing('a'), failing('b')] }).access;
    const sweep = jest.fn();
    deps.vault.guardianSweep = sweep;
    expect(await actions.stopGuarding(pairingA)).toEqual({ ok: false, reason: 'offline' });
    expect(sweep).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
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
        kind: 'payment',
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

describe('a request to replace this guardian', () => {
  const swap = 'e318b52b';
  const word = (address: string) => address.slice(2).toLowerCase().padStart(64, '0');
  const newGuardian = '0x00000000000000000000000000000000000000c2';
  const newCanceller = '0x00000000000000000000000000000000000000e2';
  const owners = [ownerKey, guardianKey] as const;
  const modules = [safeA, newCanceller] as const;
  const data = `${swap}${word(ownerKey)}${word(guardianKey)}${word(newGuardian)}`;
  const read = {
    status: 'read' as const,
    chainId: '84532',
    safeTx: {
      safe: safeA,
      to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
      value: '0',
      data,
      operation: 'delegate_call' as const,
      nonce: '3',
    },
    hash: 'aa',
    expiresAt: String(1_800_000_000 + 100),
  };
  const tx = {
    chainId: 84532,
    safe: safeA,
    to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
    value: 0n,
    data: `0x${data}`,
    operation: 'delegate_call',
    nonce: 3n,
  } as const;
  const after = {
    chainId: 84532,
    safe: safeA,
    delay: delayA,
    canceller: newCanceller,
    owner: ownerKey,
    guardian: newGuardian,
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  } as const;

  function armed() {
    const base = setup();
    base.deps.vault.pairReleaseRead = () => Promise.resolve(read);
    base.deps.vaultCore = {
      ...base.deps.vaultCore,
      replaceGuardianMatching: () => ({ tx, after }),
    };
    return base;
  }

  beforeEach(() => {
    nonceOf.mockResolvedValue(3n);
    listsOf.mockResolvedValue({ owners, modules });
    codeAt.mockResolvedValue(false);
  });

  it('shows the owner and the vault, with no amount, once the core rebuilds the same change', async () => {
    const { actions } = armed();
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({
      ok: true,
      value: {
        kind: 'replacement',
        ownerName: 'Sam phone',
        vaultName: 'Savings',
        expiresAt: 1_800_000_100,
      },
    });
  });

  it('hands the signer the new guardian, fresh reads and the owner transaction to compare', async () => {
    const { deps, actions } = armed();
    const sent: unknown[] = [];
    deps.vault.pairReleaseApprove = (_chain, _safe, replacement) => {
      sent.push(replacement);
      return Promise.resolve({ status: 'approved', parts: ['vgp1:1/1:CCCC'] });
    };
    await actions.verifyReleaseRequest(['x']);
    expect(await actions.approveRelease()).toEqual({ ok: true, value: ['vgp1:1/1:CCCC'] });
    expect(sent).toMatchObject([
      {
        newGuardian: getAddress(newGuardian),
        owners,
        modules,
        safeNonce: '3',
        proposed: { operation: 'delegate_call', nonce: '3', data },
        config: { safe: getAddress(safeA), guardian: getAddress(guardianKey) },
      },
    ]);
  });

  it('refuses a batch that does not swap exactly one owner, or swaps in this phone or the owner', async () => {
    for (const bad of [
      '',
      swap,
      `${data}${data}`,
      `${swap}${word(ownerKey)}${word(guardianKey)}${word('0x0000000000000000000000000000000000000000')}`,
      `${swap}${word(ownerKey)}${word(guardianKey)}${word(ownerKey)}`,
      `${swap}${word(ownerKey)}${word(guardianKey)}${word(guardianKey)}`,
    ]) {
      const { deps, actions } = armed();
      deps.vault.pairReleaseRead = () =>
        Promise.resolve({ ...read, safeTx: { ...read.safeTx, data: bad } });
      expect(await actions.verifyReleaseRequest(['x'])).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('refuses what the core does not build from the same reads', async () => {
    const { deps, actions } = armed();
    deps.vaultCore.replaceGuardianMatching = () => null;
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({ ok: false, reason: 'mismatch' });
    deps.vaultCore.replaceGuardianMatching = () => ({ tx: { ...tx, data: '0xdead' }, after });
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('is stale when the vault moved on or the new canceller address is taken', async () => {
    const first = armed();
    nonceOf.mockResolvedValue(4n);
    expect(await first.actions.verifyReleaseRequest(['x'])).toEqual({ ok: false, reason: 'stale' });
    nonceOf.mockResolvedValue(3n);
    codeAt.mockResolvedValue(true);
    expect(await armed().actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'stale',
    });
  });

  it('is offline when the chain cannot be read from two sources', async () => {
    nonceOf.mockResolvedValue(null);
    expect(await armed().actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'offline',
    });
    nonceOf.mockResolvedValue(3n);
    listsOf.mockResolvedValue(null);
    expect(await armed().actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'offline',
    });
    listsOf.mockResolvedValue({ owners, modules });
    codeAt.mockResolvedValue(null);
    expect(await armed().actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  // Public nodes turn bursts away for several seconds, longer than one request waits for them.
  it('looks again when a busy node turns one look away, at the scan and at approval', async () => {
    const { deps, actions } = armed();
    deps.vault.pairReleaseApprove = () =>
      Promise.resolve({ status: 'approved', parts: ['vgp1:1/1:CCCC'] });
    const turnAwayOnce = () => {
      nonceOf.mockResolvedValueOnce(null);
      listsOf.mockResolvedValueOnce(null);
      codeAt.mockResolvedValueOnce(null);
    };
    turnAwayOnce();
    expect((await actions.verifyReleaseRequest(['x'])).ok).toBe(true);
    turnAwayOnce();
    expect(await actions.approveRelease()).toEqual({ ok: true, value: ['vgp1:1/1:CCCC'] });
  });

  it('takes the nonce and the owners from the same look, at the scan and at approval', async () => {
    const movedBetweenLooks = () => {
      nonceOf.mockResolvedValueOnce(3n).mockResolvedValue(4n);
      listsOf.mockResolvedValueOnce(null);
    };
    movedBetweenLooks();
    expect(await armed().actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'stale',
    });

    nonceOf.mockResolvedValue(3n);
    const { deps, actions } = armed();
    const approve = jest.fn();
    deps.vault.pairReleaseApprove = approve;
    await actions.verifyReleaseRequest(['x']);
    movedBetweenLooks();
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'stale' });
    expect(approve).not.toHaveBeenCalled();
  });

  it('reads the chain again at approval and refuses if it moved while the sheet was open', async () => {
    const { deps, actions } = armed();
    const approve = jest.fn();
    deps.vault.pairReleaseApprove = approve;
    await actions.verifyReleaseRequest(['x']);
    listsOf.mockResolvedValue({ owners: [guardianKey, ownerKey], modules });
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'stale' });
    expect(approve).not.toHaveBeenCalled();
  });

  it('maps a signer that will not sign the rebuilt change', async () => {
    const { deps, actions } = armed();
    deps.vault.pairReleaseApprove = () =>
      Promise.resolve({ status: 'blocked', reasons: ['safe_not_paired'] });
    await actions.verifyReleaseRequest(['x']);
    expect(await actions.approveRelease()).toEqual({ ok: false, reason: 'rejected' });
  });

  it('is not offered on a vault this phone does not guard', async () => {
    const { deps, actions } = armed();
    deps.vault.pairReleaseRead = () => Promise.resolve({ ...read, chainId: '1' });
    expect(await actions.verifyReleaseRequest(['x'])).toEqual({
      ok: false,
      reason: 'no-matching-key',
    });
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

  it("passes the signer's refusal of a vault code on", async () => {
    const { deps, actions } = setup();
    deps.vault.pairVaultCode = () => Promise.resolve({ status: 'failed', reason: 'internal' });
    expect(await actions.handoverCode(pairingA)).toEqual({ ok: false, reason: 'unknown' });
  });

  it('is only for a vault this phone holds', async () => {
    const { actions } = setup({ book: { pairings: [], vaults: [], successors: [] } });
    expect(await actions.handoverCode(pairingA)).toEqual({ ok: false, reason: 'not-paired' });
  });
});

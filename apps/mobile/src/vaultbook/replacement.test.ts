import { getAddress } from 'viem';

import { signerAccount } from '../../test/fakes/wallets';
import {
  adapterDeps,
  bookOf,
  guardianKey,
  ownerKey,
  pairingA,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { testAccount } from '../../test/fakes/services';
import { fakeSigner } from '../../test/fakes/signer';
import { emptyPersona, saveVault } from '../store/persona';
import type { AdapterDeps } from './deps';
import { createReplacement, resumeReplacement } from './replacement';

jest.mock('../vaults/operations', () => ({ sendCall: jest.fn() }));
jest.mock('../vaults/recovery', () => ({
  readSafeLists: jest.fn(),
  verifyRecoveryCandidate: jest.fn(),
}));
jest.mock('../vaults/chainRead', () => ({
  ...jest.requireActual<object>('../vaults/chainRead'),
  awaitReceipt: jest.fn(),
  readSafeNonce: jest.fn(),
  readHasCode: jest.fn(),
  verifyVault: jest.fn(),
}));
import { awaitReceipt, readHasCode, readSafeNonce, verifyVault } from '../vaults/chainRead';
import { sendCall } from '../vaults/operations';
import { readSafeLists, verifyRecoveryCandidate } from '../vaults/recovery';

const send = jest.mocked(sendCall);
const receipt = jest.mocked(awaitReceipt);
const nonce = jest.mocked(readSafeNonce);
const hasCode = jest.mocked(readHasCode);
const verify = jest.mocked(verifyVault);
const lists = jest.mocked(readSafeLists);
const found = jest.mocked(verifyRecoveryCandidate);

const successorId = 'bb'.repeat(32);
const newGuardian = '0x00000000000000000000000000000000000000c2';
const newCanceller = '0x00000000000000000000000000000000000000e2';
const tx = {
  chainId: 84532,
  safe: safeA,
  to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
  value: 0n,
  data: '0xabcd',
  operation: 'delegate_call',
  nonce: 3n,
} as const;
const after = {
  chainId: 84532,
  safe: safeA,
  delay: '0x00000000000000000000000000000000000000d1',
  canceller: newCanceller,
  owner: ownerKey,
  guardian: newGuardian,
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
} as const;
const book = bookOf(
  [pairingOf(), pairingOf({ id: successorId, peer: newGuardian, peerLabel: 'New phone' })],
  [vaultOf()],
);
const accounts = [signerAccount(1, testAccount.address)];

function setup() {
  const calls: string[] = [];
  const base = adapterDeps({
    book,
    deps: { signer: fakeSigner({ kind: 'unavailable' }, accounts) },
  });
  const deps: AdapterDeps = {
    ...base,
    vaultSigner: {
      ...base.vaultSigner,
      signReplaceGuardian: (request) => {
        calls.push(`sign:${request.successor ?? 'none'}:${request.newGuardian}`);
        return Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}`, tx, after });
      },
    },
    vaultCore: {
      ...base.vaultCore,
      replaceGuardianMatching: () => ({ tx, after }),
      execCall: () => ({ to: safeA, data: '0x01', value: 0n }),
    },
    vault: {
      ...base.vault,
      pairRelease: () => Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:AAAA'] }),
      pairReleaseAccept: () => Promise.resolve({ status: 'accepted', signature: 'cd'.repeat(65) }),
      pairReplaced: (chain, safe, snapshot) => {
        calls.push(`replaced:${chain}:${safe}:${snapshot.join(',')}`);
        return Promise.resolve({ status: 'ok' });
      },
    },
  };
  const changed = jest.fn();
  const replacement = createReplacement(deps, { vaultId: pairingA, successorId }, { changed });
  return { deps, calls, changed, replacement };
}

beforeEach(() => {
  jest.resetAllMocks();
  verify.mockResolvedValue({ kind: 'protected', evidence: ['0xaa'] });
  lists.mockResolvedValue({ owners: [ownerKey, guardianKey], modules: [safeA, newCanceller] });
  nonce.mockResolvedValue(3n);
  hasCode.mockResolvedValue(false);
  receipt.mockResolvedValue({ kind: 'success', blockNumber: 9n });
  send.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
});

describe('preparing the request', () => {
  it('signs for the pairing that holds the new guardian and returns the request for the old one', async () => {
    const { replacement, calls } = setup();
    expect(await replacement.prepare()).toEqual({
      ok: true,
      value: { parts: ['vgp1:1/1:AAAA'], expiresAt: 1_800_000_000 + 240 },
    });
    expect(calls).toEqual([`sign:${successorId}:${newGuardian}`]);
  });

  it('is not paired when the vault is not one this phone owns or the pairing is unknown', async () => {
    const guarding = setup();
    guarding.deps.book.refresh = () =>
      Promise.resolve({ status: 'ok', book: bookOf([pairingOf({ role: 'guardian' })], []) });
    expect(await guarding.replacement.prepare()).toEqual({ ok: false, reason: 'not-paired' });
    const unknown = createReplacement(
      setup().deps,
      { vaultId: pairingA, successorId: 'cc'.repeat(32) },
      { changed: jest.fn() },
    );
    expect(await unknown.prepare()).toEqual({ ok: false, reason: 'not-paired' });
  });

  it('is offline when the chain cannot be read from two sources', async () => {
    verify.mockResolvedValue({ kind: 'unavailable' });
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'offline' });
    verify.mockResolvedValue({ kind: 'protected', evidence: ['0xaa'] });
    lists.mockResolvedValue(null);
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'offline' });
    lists.mockResolvedValue({ owners: [], modules: [] });
    nonce.mockResolvedValue(null);
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'offline' });
  });

  it('reads again when one look at the chain fails, since a restart would mean pairing again', async () => {
    // Trying again from the stop screen starts a new pairing with the new guardian, so a public
    // node that turns one burst away must not end the replacement.
    lists.mockResolvedValueOnce(null);
    nonce.mockResolvedValueOnce(null);
    hasCode.mockResolvedValueOnce(null);
    const prepared = await setup().replacement.prepare();
    expect(prepared.ok).toBe(true);
  });

  it('signs with the nonce and the owners of one look', async () => {
    const { replacement, deps } = setup();
    const signedWith: bigint[] = [];
    const sign = deps.vaultSigner.signReplaceGuardian.bind(deps.vaultSigner);
    deps.vaultSigner.signReplaceGuardian = (request) => {
      signedWith.push(request.safeNonce);
      return sign(request);
    };
    nonce.mockResolvedValueOnce(3n).mockResolvedValue(4n);
    lists.mockResolvedValueOnce(null);
    await replacement.prepare();
    expect(signedWith).toEqual([4n]);
  });

  it('stops when the chain does not show the vault as agreed', async () => {
    verify.mockResolvedValue({ kind: 'mismatch', field: 'owners' });
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('is rejected when the person cancels the signing sheet', async () => {
    const { deps, replacement } = setup();
    deps.vaultSigner.signReplaceGuardian = () => Promise.resolve({ kind: 'cancelled' });
    expect(await replacement.prepare()).toEqual({ ok: false, reason: 'rejected' });
  });

  it('refuses a transaction the core does not rebuild from the same reads', async () => {
    const { deps, replacement } = setup();
    deps.vaultCore.replaceGuardianMatching = () => null;
    expect(await replacement.prepare()).toEqual({ ok: false, reason: 'mismatch' });
    deps.vaultCore.replaceGuardianMatching = () => ({ tx: { ...tx, data: '0xdead' }, after });
    expect(await replacement.prepare()).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('is stale when the new canceller address already holds code', async () => {
    hasCode.mockResolvedValue(true);
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'stale' });
    hasCode.mockResolvedValue(null);
    expect(await setup().replacement.prepare()).toEqual({ ok: false, reason: 'offline' });
  });

  it('fails with the signer reason when the request cannot be made', async () => {
    const { deps, replacement } = setup();
    deps.vault.pairRelease = () => Promise.resolve({ status: 'failed', reason: 'locked' });
    expect(await replacement.prepare()).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('finishing with the old guardian answer', () => {
  it('sends, waits for the chain, records the new guardian and reports the label', async () => {
    const { replacement, calls, changed, deps } = setup();
    deps.persona.set(() =>
      saveVault(emptyPersona, {
        config: {
          ...after,
          guardian: guardianKey,
          canceller: '0x00000000000000000000000000000000000000e1',
        },
        guardianLabel: 'Sam phone',
        createdBlock: 1n,
        createdAtMs: 0,
        watchedAtMs: null,
        queuedHere: [],
        tested: false,
      }),
    );
    await replacement.prepare();
    expect(await replacement.finish(['vgp1:1/1:BBBB'])).toEqual({
      kind: 'done',
      guardianLabel: 'New phone',
      vaultId: pairingA,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(calls).toContain(`replaced:84532:${safeA}:0xaa`);
    expect(deps.persona.get().vaults[0]?.config.guardian).toBe(newGuardian);
    expect(changed).toHaveBeenCalled();
  });

  it('refuses before a request exists and after it has run out', async () => {
    const { replacement, deps } = setup();
    expect(await replacement.finish(['x'])).toEqual({ kind: 'failed', reason: 'expired' });
    await replacement.prepare();
    let now = 1_800_000_000_000;
    deps.nowMs = () => now;
    now += 241_000;
    expect(await replacement.finish(['x'])).toEqual({ kind: 'failed', reason: 'expired' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the request open when the scan is not the answer', async () => {
    const { replacement, deps } = setup();
    await replacement.prepare();
    deps.vault.pairReleaseAccept = () =>
      Promise.resolve({ status: 'failed', reason: 'bad_signature' });
    expect(await replacement.finish(['vgp1:1/1:BBBB'])).toEqual({
      kind: 'again',
      reason: 'invalid',
    });
    deps.vault.pairReleaseAccept = () =>
      Promise.resolve({ status: 'accepted', signature: 'cd'.repeat(65) });
    expect((await replacement.finish(['vgp1:1/1:BBBB'])).kind).toBe('done');
  });

  it('is stale when the vault moved after the request was signed', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    nonce.mockResolvedValue(4n);
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'stale' });
    expect(send).not.toHaveBeenCalled();
  });

  it('is stale when the owners or modules changed', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    lists.mockResolvedValue({ owners: [guardianKey, ownerKey], modules: [safeA, newCanceller] });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'stale' });
  });

  it('looks again after the answer when a busy node turns one look away', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    nonce.mockResolvedValueOnce(null);
    lists.mockResolvedValueOnce(null);
    expect((await replacement.finish(['a'])).kind).toBe('done');
  });

  // A number kept from one look and owners from a later one would describe no moment the vault had.
  it('takes the nonce and the owners from the same look after the answer', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    nonce.mockResolvedValueOnce(3n).mockResolvedValue(4n);
    lists.mockResolvedValueOnce(null);
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'stale' });
    expect(send).not.toHaveBeenCalled();
  });

  it('is offline when the chain cannot be read again', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    nonce.mockResolvedValue(null);
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('maps a transaction that was mined and reverted', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    receipt.mockResolvedValue({ kind: 'reverted' });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'reverted' });
  });

  it('times out when the network never shows the receipt', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    receipt.mockResolvedValue({ kind: 'pending' });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'timeout' });
  });

  it('maps the ways the send itself can fail', async () => {
    const cases = [
      [{ kind: 'unreachable' }, 'offline'],
      [{ kind: 'short-of-fee', shortfall: 1n }, 'short-of-fee'],
      [{ kind: 'cancelled' }, 'rejected'],
      [{ kind: 'locked' }, 'unavailable'],
    ] as const;
    for (const [result, reason] of cases) {
      const { replacement } = setup();
      await replacement.prepare();
      send.mockResolvedValue(result);
      expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason });
    }
  });

  it('records nothing when the chain shows a different vault', async () => {
    const { replacement, calls } = setup();
    await replacement.prepare();
    verify.mockResolvedValue({ kind: 'mismatch', field: 'owners' });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(calls.some((entry) => entry.startsWith('replaced'))).toBe(false);
  });

  it('is offline when the new vault cannot be read after the receipt', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    verify.mockResolvedValue({ kind: 'unavailable' });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('is unknown when the signer will not apply the new pin', async () => {
    const { replacement, deps } = setup();
    await replacement.prepare();
    deps.vault.pairReplaced = () => Promise.resolve({ status: 'failed', reason: 'failed' });
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'unknown' });
  });

  it('cannot be answered twice', async () => {
    const { replacement } = setup();
    await replacement.prepare();
    await replacement.finish(['a']);
    expect(await replacement.finish(['a'])).toEqual({ kind: 'failed', reason: 'expired' });
  });
});

describe('resuming after the transaction was mined', () => {
  const swapped = {
    kind: 'verified' as const,
    safe: getAddress(safeA),
    delay: getAddress(after.delay),
    canceller: getAddress(newCanceller),
    owner: getAddress(ownerKey),
    guardian: getAddress(newGuardian),
    cooldownSecs: 172_800,
    evidence: ['0xaa'] as const,
  };

  function reopened(
    pairReplaced?: () => Promise<{ status: 'ok' } | { status: 'failed'; reason: 'failed' }>,
  ) {
    const { deps } = setup();
    const kept: string[] = [];
    deps.vault.pairReplaced = (chain, safe, snapshot) => {
      kept.push(`${chain}:${safe}:${snapshot.join(',')}`);
      return pairReplaced?.() ?? Promise.resolve({ status: 'ok' });
    };
    deps.vault.pairRelease = jest.fn();
    return { deps, kept, changed: jest.fn() };
  }

  it('finishes the pin and gives the handover when the chain already shows the new guardian', async () => {
    const { deps, kept, changed } = reopened();
    verify.mockImplementation((_pair, _core, config) =>
      Promise.resolve(
        config.guardian === getAddress(newGuardian)
          ? { kind: 'protected', evidence: ['0xaa'] }
          : { kind: 'mismatch', field: 'owners' },
      ),
    );
    found.mockResolvedValue(swapped);
    expect(await resumeReplacement(deps, pairingA, { changed })).toEqual({
      kind: 'done',
      guardianLabel: 'New phone',
      vaultId: pairingA,
    });
    expect(kept).toEqual([`84532:${getAddress(safeA)}:0xaa`]);
    expect(changed).toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(deps.vault.pairRelease).not.toHaveBeenCalled();
  });

  it('does nothing when the vault still has its old guardian, so a new request can be made', async () => {
    const { deps, kept } = reopened();
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'none',
    });
    expect(kept).toEqual([]);
    expect(found).not.toHaveBeenCalled();
  });

  it('does nothing for a vault this phone does not own', async () => {
    const { deps } = reopened();
    expect(await resumeReplacement(deps, 'cc'.repeat(32), { changed: jest.fn() })).toEqual({
      kind: 'none',
    });
  });

  it('is offline when the chain cannot be read', async () => {
    const { deps } = reopened();
    verify.mockResolvedValue({ kind: 'unavailable' });
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'failed',
      reason: 'offline',
    });
    verify.mockResolvedValue({ kind: 'mismatch', field: 'owners' });
    found.mockResolvedValue({ kind: 'unreadable' });
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'failed',
      reason: 'offline',
    });
  });

  it('stops when the chain shows a guardian this phone never paired', async () => {
    const { deps, kept } = reopened();
    verify.mockResolvedValue({ kind: 'mismatch', field: 'owners' });
    found.mockResolvedValue({
      ...swapped,
      guardian: getAddress('0x00000000000000000000000000000000000000f9'),
    });
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'failed',
      reason: 'mismatch',
    });
    found.mockResolvedValue({ kind: 'not-a-vault' });
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'failed',
      reason: 'mismatch',
    });
    expect(kept).toEqual([]);
  });

  it('keeps failing closed when the signer will not apply the pin', async () => {
    const { deps } = reopened(() => Promise.resolve({ status: 'failed', reason: 'failed' }));
    verify.mockImplementation((_pair, _core, config) =>
      Promise.resolve(
        config.guardian === getAddress(newGuardian)
          ? { kind: 'protected', evidence: ['0xaa'] }
          : { kind: 'mismatch', field: 'owners' },
      ),
    );
    found.mockResolvedValue(swapped);
    expect(await resumeReplacement(deps, pairingA, { changed: jest.fn() })).toEqual({
      kind: 'failed',
      reason: 'unknown',
    });
  });
});

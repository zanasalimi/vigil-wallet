import { getAddress } from 'viem';

import { signerAccount, walletIdOf } from '../../test/fakes/wallets';
import { markPhraseChecked } from '../store/persona';
import {
  adapterDeps,
  adapterReader,
  delayA,
  guardianBook,
  guardianKey,
  ownerBook,
  ownerKey,
  pairingA,
  safeA,
} from '../../test/fakes/adapter';
import { testAccount } from '../../test/fakes/services';
import { fakeSigner } from '../../test/fakes/signer';
import type { VaultConfig } from '../vaults/types';
import type { AdapterDeps } from './deps';
import { createOwnerActions } from './ownerActions';

jest.mock('../vaults/operations', () => ({
  sendCall: jest.fn(),
  sendTopUp: jest.fn(),
  sendVaultOperation: jest.fn(),
}));
jest.mock('../vaults/queue', () => ({
  ...jest.requireActual<object>('../vaults/queue'),
  loadQueue: jest.fn(),
}));
jest.mock('../send/prepare', () => ({ prepareCallSettled: jest.fn() }));
jest.mock('../vaults/chainRead', () => ({
  ...jest.requireActual<object>('../vaults/chainRead'),
  awaitReceipt: jest.fn(),
  lookReceipt: jest.fn(),
  readVaultNonce: jest.fn(),
  readSafeNonce: jest.fn(),
}));
jest.mock('../vaults/setup', () => ({
  checkDeployed: jest.fn(),
  startSetup: jest.fn(),
  checkSetup: jest.fn(),
}));
import { prepareCallSettled } from '../send/prepare';
import { awaitReceipt, lookReceipt, readSafeNonce, readVaultNonce } from '../vaults/chainRead';
import { sendCall, sendTopUp, sendVaultOperation } from '../vaults/operations';
import { loadQueue } from '../vaults/queue';
import { checkDeployed } from '../vaults/setup';

const sent = jest.mocked(sendVaultOperation);
const sentCall = jest.mocked(sendCall);
const sentTopUp = jest.mocked(sendTopUp);
const queue = jest.mocked(loadQueue);
const prepared = jest.mocked(prepareCallSettled);
const receipt = jest.mocked(awaitReceipt);
const look = jest.mocked(lookReceipt);
const vaultNonce = jest.mocked(readVaultNonce);
const safeNonce = jest.mocked(readSafeNonce);
const deployed = jest.mocked(checkDeployed);

const recipient = '0x00000000000000000000000000000000000000f1';
const evenAccounts = [signerAccount(1, testAccount.address)];
const plannedConfig: VaultConfig = {
  chainId: 11_155_111,
  safe: safeA,
  delay: delayA,
  canceller: '0x00000000000000000000000000000000000000c1',
  owner: ownerKey,
  guardian: guardianKey,
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
};

function setup(extra: Partial<AdapterDeps> = {}, book = ownerBook) {
  const changed = jest.fn();
  const deps = adapterDeps({
    book,
    deps: { signer: fakeSigner({ kind: 'unavailable' }, evenAccounts), ...extra },
  });
  return { deps, changed, actions: createOwnerActions(deps, { changed }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  receipt.mockResolvedValue({ kind: 'success', blockNumber: 1n });
  look.mockResolvedValue({ kind: 'success', blockNumber: 1n });
});

describe('prerequisites', () => {
  it('says whether the wallet is backed up and what the creation fee is short by', async () => {
    const { deps, actions } = setup({}, { pairings: [], vaults: [], successors: [] });
    deps.vaultCore = {
      ...deps.vaultCore,
      plan: () => ({
        ok: true,
        config: {} as never,
        gasReserve: 500n,
        gasLimit: 1000n,
      }),
    };
    const poor = { ...deps, access: { ...deps.access } };
    expect((await createOwnerActions(poor, { changed: jest.fn() }).prerequisites()).backedUp).toBe(
      false,
    );
    deps.persona.set((persona) => ({
      ...persona,
      backup: { ...persona.backup, phrase: markPhraseChecked(persona.backup, 1).phrase },
    }));
    const result = await actions.prerequisites();
    expect(result.backedUp).toBe(true);
    expect(result.feeShortfall).toBe(0n);
  });

  it('names the wallet the vault would be made from, which is the one the fee must reach', async () => {
    const { actions } = setup({}, { pairings: [], vaults: [], successors: [] });
    expect((await actions.prerequisites()).owner).toBe(evenAccounts[0]?.walletId);
  });

  it('reports the shortfall when the account cannot pay', async () => {
    const reader = (url: string) => adapterReader(url, { balance: () => Promise.resolve(100n) });
    const base = adapterDeps({
      book: { pairings: [], vaults: [], successors: [] },
      readers: [reader('a'), reader('b')],
    });
    const deps: AdapterDeps = {
      ...base,
      signer: fakeSigner({ kind: 'unavailable' }, evenAccounts),
      vaultCore: {
        ...base.vaultCore,
        plan: () => ({ ok: true, config: {} as never, gasReserve: 500n, gasLimit: 1000n }),
      },
    };
    const result = await createOwnerActions(deps, { changed: jest.fn() }).prerequisites();
    // 500 reserve + 1000 gas at a 2,100 cap, less the 100 held.
    expect(result.feeShortfall).toBe(500n + 1000n * 2100n - 100n);
  });

  it('says the fee could not be checked when the balance cannot be read', async () => {
    const reader = (url: string) =>
      adapterReader(url, { balance: () => Promise.reject(new Error('rpc down')) });
    const base = adapterDeps({
      book: { pairings: [], vaults: [], successors: [] },
      readers: [reader('a'), reader('b')],
    });
    const deps: AdapterDeps = {
      ...base,
      signer: fakeSigner({ kind: 'unavailable' }, evenAccounts),
      vaultCore: {
        ...base.vaultCore,
        plan: () => ({ ok: true, config: {} as never, gasReserve: 500n, gasLimit: 1000n }),
      },
    };
    const result = await createOwnerActions(deps, { changed: jest.fn() }).prerequisites();
    expect(result.feeShortfall).toBeNull();
  });
});

describe('a fee read a node drops', () => {
  const failingFirst = (failures: number) => {
    let asked = 0;
    const reader = (url: string) =>
      adapterReader(url, {
        balance: () => {
          asked += 1;
          return asked <= failures ? Promise.reject(new Error('rpc down')) : Promise.resolve(100n);
        },
      });
    const sleep = jest.fn<Promise<void>, [number]>(() => Promise.resolve());
    const base = adapterDeps({
      book: { pairings: [], vaults: [], successors: [] },
      readers: [reader('a'), reader('b')],
      deps: { signer: fakeSigner({ kind: 'unavailable' }, evenAccounts), sleep },
    });
    const deps: AdapterDeps = {
      ...base,
      vaultCore: {
        ...base.vaultCore,
        plan: () => ({ ok: true, config: plannedConfig, gasReserve: 1n, gasLimit: 0n }),
      },
    };
    return {
      sleep,
      actions: createOwnerActions(deps, { changed: jest.fn() }),
      asked: () => asked,
    };
  };

  it('is asked once more after a short wait', async () => {
    const { actions, sleep } = failingFirst(2);
    expect((await actions.prerequisites()).feeShortfall).toBe(0n);
    expect(sleep.mock.calls).toEqual([[1000]]);
  });

  it('leaves the fee unchecked when it fails again', async () => {
    const { actions, sleep, asked } = failingFirst(Number.MAX_SAFE_INTEGER);
    expect((await actions.prerequisites()).feeShortfall).toBeNull();
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(4);
  });
});

describe('createVault', () => {
  const backedUp = (deps: AdapterDeps) => {
    deps.persona.set((persona) => ({
      ...persona,
      backup: { ...persona.backup, phrase: markPhraseChecked(persona.backup, 1).phrase },
    }));
  };
  const planned = (deps: AdapterDeps): AdapterDeps => ({
    ...deps,
    vaultCore: {
      ...deps.vaultCore,
      plan: () => ({ ok: true, config: {} as never, gasReserve: 1n, gasLimit: 1n }),
    },
  });

  it('refuses until the wallet is backed up', async () => {
    const { actions } = setup();
    expect(await actions.createVault(jest.fn())).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('refuses a fifth vault and an offline phone', async () => {
    const { deps } = setup({}, { pairings: [], vaults: [], successors: [] });
    backedUp(deps);
    const full = planned({
      ...deps,
      vault: { ...deps.vault, vaultLimits: () => ({ owned: 0, guarded: 8 }) },
    });
    expect(await createOwnerActions(full, { changed: jest.fn() }).createVault(jest.fn())).toEqual({
      ok: false,
      reason: 'owned-full',
    });
    const offline: AdapterDeps = {
      ...planned(deps),
      access: { ...deps.access, signingPair: () => null },
    };
    expect(
      await createOwnerActions(offline, { changed: jest.fn() }).createVault(jest.fn()),
    ).toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  it('passes when the wallet can pay and has a free account', async () => {
    const { deps } = setup({}, { pairings: [], vaults: [], successors: [] });
    backedUp(deps);
    const steps: string[] = [];
    const result = await createOwnerActions(planned(deps), { changed: jest.fn() }).createVault(
      (step) => steps.push(step),
    );
    expect(result).toEqual({ ok: true, value: undefined });
    expect(steps).toEqual(['creating', 'confirming']);
  });
});

describe('continueSetup', () => {
  const provisional = {
    ...ownerBook,
    vaults: ownerBook.vaults.map((entry) => ({
      ...entry,
      state: { kind: 'provisional' as const },
    })),
  };

  it('pins the vault once the chain shows it', async () => {
    const pinned: string[][] = [];
    const { deps, actions, changed } = setup({}, provisional);
    deps.vault.pairVerified = (_c, _s, snapshot) => {
      pinned.push(snapshot);
      return Promise.resolve({ status: 'ok' });
    };
    deployed.mockResolvedValue({
      kind: 'verified',
      check: { kind: 'protected', evidence: ['0xaa'] },
      createdBlock: 9n,
    });
    expect(await actions.continueSetup(jest.fn())).toEqual({ ok: true, value: undefined });
    expect(pinned).toEqual([['0xaa']]);
    expect(deps.persona.get().vaults[0]?.createdBlock).toBe(9n);
    expect(changed).toHaveBeenCalled();
  });

  it('abandons a vault the chain shows differently', async () => {
    const { deps, actions } = setup({}, provisional);
    const abandoned = jest.fn(() => Promise.resolve({ status: 'ok' as const }));
    deps.vault.pairAbandon = abandoned;
    deployed.mockResolvedValue({
      kind: 'verified',
      check: { kind: 'mismatch', field: 'owners' },
      createdBlock: 1n,
    });
    expect(await actions.continueSetup(jest.fn())).toEqual({ ok: false, reason: 'mismatch' });
    expect(abandoned).toHaveBeenCalled();
  });

  it('has nothing to do when no vault is waiting to be confirmed', async () => {
    const { actions } = setup();
    expect(await actions.continueSetup(jest.fn())).toEqual({ ok: true, value: undefined });
    expect(deployed).not.toHaveBeenCalled();
  });
});

describe('withdrawals', () => {
  const item = {
    nonce: 4n,
    fields: {
      to: recipient as `0x${string}`,
      value: 7n,
      data: '0x' as const,
      operation: 0 as const,
    },
    txHash: '0x01' as const,
    queuedAt: 1n,
    unlocksAt: 2n,
    expiresAt: null,
    status: 'ready' as const,
    executable: true,
    foreign: false,
  };

  async function quoteWith(verdict: AdapterDeps['backend']['verdict']) {
    const { deps } = setup();
    deps.vaultCore = {
      ...deps.vaultCore,
      queueCall: () => ({ to: safeA, data: '0x', value: 0n }),
    };
    deps.backend = { ...deps.backend, verdict };
    const quoting = createOwnerActions(deps, { changed: jest.fn() });
    prepared.mockResolvedValue({
      ok: true,
      prepared: { maxTotalFee: 99n, unsignedTransaction: '0x02' } as never,
    });
    return quoting.quoteWithdraw(pairingA, 7n, recipient);
  }

  it('quotes the fee and the wait, and says it was simulated when the server answered', async () => {
    const result = await quoteWith(() =>
      Promise.resolve({ ok: true, verdict: {} as never, implementations: [] }),
    );
    expect(result).toEqual({
      ok: true,
      value: { feeWei: 99n, hours: 48, readyAt: 1_800_000_000 + 172_800, simulated: true },
    });
  });

  it('never says simulated when the server refused, timed out or threw', async () => {
    for (const verdict of [
      () => Promise.resolve({ ok: false as const, reason: 'timeout' as const }),
      () => Promise.reject(new Error('down')),
    ]) {
      const result = await quoteWith(verdict);
      expect(result).toMatchObject({ ok: true, value: { simulated: false } });
    }
  });

  // The quote only reads, so it looks again like the send that follows it.
  it('quotes through the read that looks again, with this phone pause', async () => {
    await quoteWith(() => Promise.reject(new Error('down')));
    expect(prepared).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ from: getAddress(ownerKey) }),
      expect.any(Function),
    );
  });

  it('refuses a recipient that is not an address', async () => {
    const { actions } = setup();
    expect(await actions.quoteWithdraw(pairingA, 7n, 'nope')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('queues the withdrawal, remembers it, and says when it can go through', async () => {
    const { deps, actions, changed } = setup();
    sent.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: '0x77' });
    const result = await actions.startWithdraw(pairingA, 7n, recipient);
    expect(result).toEqual({ ok: true, value: { readyAt: 1_800_000_000 + 172_800 } });
    expect(sent.mock.calls[0]?.[1]).toMatchObject({
      walletId: walletIdOf(1),
      operation: { kind: 'queue', item: { to: recipient, value: 7n } },
    });
    expect(deps.persona.get().vaults[0]?.queuedHere).toEqual(['0x77']);
    expect(changed).toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'cancelled' as const }, 'rejected'],
    [{ kind: 'unreachable' as const }, 'offline'],
    [{ kind: 'short-of-fee' as const, shortfall: 1n }, 'unknown'],
  ])('maps %p to %s', async (outcome, reason) => {
    const { actions } = setup();
    sent.mockResolvedValue(outcome);
    expect(await actions.startWithdraw(pairingA, 7n, recipient)).toEqual({ ok: false, reason });
  });

  it('reports a transaction that was mined and reverted', async () => {
    const { actions } = setup();
    sent.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    receipt.mockResolvedValue({ kind: 'reverted' });
    expect(await actions.startWithdraw(pairingA, 7n, recipient)).toEqual({
      ok: false,
      reason: 'unknown',
    });
  });

  it('executes a ready item by its nonce', async () => {
    const { actions } = setup();
    queue.mockResolvedValue({
      kind: 'ok',
      state: { txNonce: 4n, queueNonce: 5n, cooldown: 0n, expiration: 0n, headTimestamp: 0n },
      items: [item],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: [],
      historyComplete: true,
    });
    sent.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    expect(await actions.executeQueued(pairingA, 4n)).toEqual({ ok: true, value: undefined });
    expect(sent.mock.calls[0]?.[1]).toMatchObject({
      operation: { kind: 'execute', item: item.fields },
    });
  });

  it('does not execute an item that is not there', async () => {
    const { actions } = setup();
    queue.mockResolvedValue({ kind: 'unavailable' });
    expect(await actions.executeQueued(pairingA, 4n)).toEqual({ ok: false, reason: 'unavailable' });
    expect(sent).not.toHaveBeenCalled();
  });

  it('does not act on a vault this phone guards', async () => {
    const { actions } = setup({}, guardianBook);
    expect(await actions.startWithdraw(pairingA, 7n, recipient)).toEqual({
      ok: false,
      reason: 'not-paired',
    });
  });
});

describe('early release', () => {
  function early() {
    const asked: string[] = [];
    const base = setup();
    base.deps.vaultSigner = {
      ...base.deps.vaultSigner,
      signSafeTx: () => Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` }),
    };
    base.deps.vaultCore = {
      ...base.deps.vaultCore,
      execCall: () => ({ to: safeA, data: '0x01', value: 0n }),
    };
    base.deps.vault.pairRelease = (chain, tx) => {
      asked.push(`${chain}:${tx.nonce}:${tx.to}`);
      return Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:AAAA'] });
    };
    base.deps.vault.pairReleaseAccept = () =>
      Promise.resolve({ status: 'accepted', signature: 'cd'.repeat(65) });
    return { ...base, actions: createOwnerActions(base.deps, { changed: base.changed }), asked };
  }

  it('signs, shows the request, takes the guardian answer and sends the release', async () => {
    const { actions, asked, changed } = early();
    vaultNonce.mockResolvedValue(6n);
    safeNonce.mockResolvedValue(6n);
    sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    const start = await actions.startEarlyRelease(pairingA, 7n, recipient);
    expect(start).toEqual({
      ok: true,
      value: { parts: ['vgp1:1/1:AAAA'], expiresAt: 1_800_000_000 + 240 },
    });
    expect(asked).toEqual([`84532:6:${recipient}`]);
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: true,
      value: undefined,
    });
    expect(sentCall).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalled();
    // The request is spent: the same answer cannot send it twice.
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('does not call a release done until the chain shows it', async () => {
    const { actions } = early();
    vaultNonce.mockResolvedValue(6n);
    safeNonce.mockResolvedValue(6n);
    sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    receipt.mockResolvedValue({ kind: 'pending' });
    await actions.startEarlyRelease(pairingA, 7n, recipient);
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: false,
      reason: 'unconfirmed',
    });
  });

  it('reports a release the network refused', async () => {
    const { actions } = early();
    vaultNonce.mockResolvedValue(6n);
    safeNonce.mockResolvedValue(6n);
    sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    receipt.mockResolvedValue({ kind: 'reverted' });
    await actions.startEarlyRelease(pairingA, 7n, recipient);
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: false,
      reason: 'reverted',
    });
  });

  it('does not send when the vault moved on after the request', async () => {
    const { actions } = early();
    vaultNonce.mockResolvedValue(6n);
    safeNonce.mockResolvedValue(7n);
    await actions.startEarlyRelease(pairingA, 7n, recipient);
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(sentCall).not.toHaveBeenCalled();
  });

  it('keeps the request open when the scan is not the guardian answer', async () => {
    const { actions, deps } = early();
    vaultNonce.mockResolvedValue(6n);
    await actions.startEarlyRelease(pairingA, 7n, recipient);
    deps.vault.pairReleaseAccept = () =>
      Promise.resolve({ status: 'failed', reason: 'bad_signature' });
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: false,
      reason: 'invalid',
    });
    deps.vault.pairReleaseAccept = () =>
      Promise.resolve({ status: 'accepted', signature: 'cd'.repeat(65) });
    safeNonce.mockResolvedValue(6n);
    sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    expect(await actions.finishEarlyRelease(['vgp1:1/1:BBBB'])).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it('refuses an answer after the window', async () => {
    const { actions } = early();
    expect(await actions.finishEarlyRelease([])).toEqual({ ok: false, reason: 'expired' });
  });

  it('fails when the vault is not the one agreed on', async () => {
    const { actions } = early();
    vaultNonce.mockResolvedValue('mismatch');
    expect(await actions.startEarlyRelease(pairingA, 7n, recipient)).toEqual({
      ok: false,
      reason: 'mismatch',
    });
  });

  it('stops when the owner declines the signing sheet', async () => {
    const { actions, deps } = early();
    vaultNonce.mockResolvedValue(6n);
    deps.vaultSigner = {
      ...deps.vaultSigner,
      signSafeTx: () => Promise.resolve({ kind: 'cancelled' }),
    };
    expect(await actions.startEarlyRelease(pairingA, 7n, recipient)).toEqual({
      ok: false,
      reason: 'rejected',
    });
  });

  describe('a release that is not confirmed', () => {
    async function unconfirmed() {
      const parts = early();
      vaultNonce.mockResolvedValue(6n);
      safeNonce.mockResolvedValue(6n);
      sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
      receipt.mockResolvedValue({ kind: 'pending' });
      await parts.actions.startEarlyRelease(pairingA, 7n, recipient);
      await parts.actions.finishEarlyRelease(['vgp1:1/1:BBBB']);
      return parts.actions;
    }

    it('blocks a new early release until both nodes show the first one mined', async () => {
      const actions = await unconfirmed();
      look.mockResolvedValue({ kind: 'pending' });
      expect(await actions.startEarlyRelease(pairingA, 7n, recipient)).toEqual({
        ok: false,
        reason: 'release-pending',
      });
      look.mockResolvedValue({ kind: 'success', blockNumber: 3n });
      expect((await actions.startEarlyRelease(pairingA, 7n, recipient)).ok).toBe(true);
    });

    it('blocks a new queue for the same vault', async () => {
      const actions = await unconfirmed();
      look.mockResolvedValue({ kind: 'pending' });
      expect(await actions.startWithdraw(pairingA, 7n, recipient)).toEqual({
        ok: false,
        reason: 'release-pending',
      });
      expect(sent).not.toHaveBeenCalled();
    });

    it('lets a new one start once the Safe nonce has moved', async () => {
      const actions = await unconfirmed();
      look.mockResolvedValue({ kind: 'pending' });
      safeNonce.mockResolvedValue(7n);
      vaultNonce.mockResolvedValue(7n);
      expect((await actions.startEarlyRelease(pairingA, 7n, recipient)).ok).toBe(true);
    });

    it('stays blocked when the Safe nonce cannot be read', async () => {
      const actions = await unconfirmed();
      look.mockResolvedValue({ kind: 'pending' });
      safeNonce.mockResolvedValue(null);
      expect(await actions.startEarlyRelease(pairingA, 7n, recipient)).toEqual({
        ok: false,
        reason: 'release-pending',
      });
    });
  });
});

describe('top up', () => {
  it('plans a guardian top up from the guardian floor and the balance held', async () => {
    const { actions } = setup({
      vaultCore: {
        ...adapterDeps().vaultCore,
        guardianGasFloor: () => 900n,
        plan: () => ({ ok: true, config: {} as never, gasReserve: 5_000n, gasLimit: 1n }),
      },
    });
    expect(await actions.topUpPlan({ kind: 'guardian', vaultId: pairingA })).toEqual({
      ok: true,
      value: { have: 10n ** 18n, need: 300n, cap: 5_000n, leftover: 0n },
    });
  });

  it('sends the guardian its fees from the owner account', async () => {
    const { actions } = setup();
    sentTopUp.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    expect(await actions.topUp({ kind: 'guardian', vaultId: pairingA }, 5n)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(sentTopUp.mock.calls[0]?.[1]).toMatchObject({
      guardian: getAddress(guardianKey),
      amount: 5n,
      from: expect.any(String) as string,
    });
  });

  it('adds to the vault itself', async () => {
    const { actions } = setup();
    sentCall.mockResolvedValue({ kind: 'sent', hash: '0xabc', itemHash: null });
    await actions.topUp({ kind: 'vault', vaultId: pairingA }, 5n);
    expect(sentCall.mock.calls[0]?.[1].call).toEqual({
      to: getAddress(safeA),
      value: 5n,
      data: '0x',
    });
  });

  it('plans a vault deposit as what the wallet holds less the fee', async () => {
    const { actions } = setup();
    const result = await actions.topUpPlan({ kind: 'vault', vaultId: pairingA });
    expect(result).toMatchObject({
      ok: true,
      value: { have: 10n ** 18n, need: 10n ** 18n - 100_000n * 2100n },
    });
  });

  it('on the guardian phone shows what could be returned', async () => {
    const { actions } = setup(
      { vaultCore: { ...adapterDeps().vaultCore, guardianGasFloor: () => 900n } },
      guardianBook,
    );
    const result = await actions.topUpPlan({ kind: 'guardian', vaultId: pairingA });
    expect(result).toMatchObject({ ok: true, value: { leftover: 10n ** 18n } });
  });
});

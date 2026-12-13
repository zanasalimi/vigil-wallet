import {
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  type Address,
  type Hex,
} from 'viem';

import type { PairedPeer, PairedState, PairFailureReason } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { ReplaceGuardianOutcome } from '../signing/native';
import type { SigningOutcome } from '../signing/signer';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import type { VaultCore } from './core';
import { delayAbi } from './delayAbi';
import { releaseWindowMs } from './release';
import { createReplaceController, type ReplaceDeps } from './replace';
import { safeAbi, safeSentinel } from './safeAbi';
import type { VaultConfig, VaultRecord } from './types';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const newGuardian: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const newCanceller: Address = '0x4444444444444444444444444444444444444444';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const ownerSignature: Hex = `0x${'11'.repeat(65)}`;
const guardianSignature = '22'.repeat(65);

const config: VaultConfig = {
  chainId: 84532,
  safe,
  delay,
  canceller,
  owner,
  guardian,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
};
const after: VaultConfig = { ...config, guardian: newGuardian, canceller: newCanceller };
const record: VaultRecord = {
  config,
  guardianLabel: 'Pixel 8',
  createdBlock: 95n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};
const successor: PairedPeer = {
  role: 'main',
  own: owner,
  peer: newGuardian,
  peerLabel: 'Pixel 9',
  chainId: '84532',
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
  createdAt: '1',
};
const peer: PairedPeer = { ...successor, peer: guardian, peerLabel: 'Pixel 8' };
const pairedAfterPairing: PairedState = { peer, vaults: [], successor };

const replacementTx = (nonce: bigint) =>
  ({
    chainId: 84532,
    safe,
    to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
    value: 0n,
    data: '0xabcd',
    operation: 'delegate_call',
    nonce,
  }) as const;

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

interface World {
  owners: readonly Address[];
  modules: readonly Address[];
  nonce: bigint;
  /** What the delay module answers, for a chain that has moved on. */
  cooldown?: bigint;
  receipt?: 'success' | 'reverted' | null;
  /** Whether the new canceller's address already holds code. */
  deployed?: boolean;
}

function readerOf(world: () => World, overrides: Partial<ChainReader> = {}): ChainReader {
  const owners = encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' });
  const modules = encodeFunctionData({
    abi: safeAbi,
    functionName: 'getModulesPaginated',
    args: [safeSentinel, 10n],
  });
  const nonce = encodeFunctionData({ abi: safeAbi, functionName: 'nonce' });
  const cooldown = encodeFunctionData({ abi: delayAbi, functionName: 'txCooldown' });
  const expiration = encodeFunctionData({ abi: delayAbi, functionName: 'txExpiration' });
  return fakeReader('https://a.example', {
    call: (to, data) => {
      const now = world();
      if (to === safe && data === owners) {
        return Promise.resolve(
          encodeFunctionResult({
            abi: safeAbi,
            functionName: 'getOwners',
            result: [...now.owners],
          }),
        );
      }
      if (to === safe && data === modules) {
        return Promise.resolve(
          encodeFunctionResult({
            abi: safeAbi,
            functionName: 'getModulesPaginated',
            result: [[...now.modules], safeSentinel],
          }),
        );
      }
      if (to === safe && data === nonce) return Promise.resolve(word(now.nonce));
      if (to === delay && data === cooldown) return Promise.resolve(word(now.cooldown ?? 86_400n));
      if (to === delay && data === expiration) return Promise.resolve(word(604_800n));
      return Promise.reject(new Error('execution reverted'));
    },
    code: () => Promise.resolve(world().deployed === true ? '0x6080' : '0x'),
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    balance: () => Promise.resolve(10n ** 18n),
    transactionCount: () => Promise.resolve(0),
    estimateGas: () => Promise.resolve(60_000n),
    l1Fee: () => Promise.resolve(1n),
    feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
    broadcast: () => Promise.resolve('0x01'),
    receipt: () => {
      const status = world().receipt;
      return Promise.resolve(
        status === undefined || status === null ? null : { status, blockNumber: 101n, feePaid: 1n },
      );
    },
    ...overrides,
  });
}

const before = (): World => ({ owners: [guardian, owner], modules: [canceller, delay], nonce: 7n });
const ran = (): World => ({
  owners: [newGuardian, owner],
  modules: [newCanceller, delay],
  nonce: 8n,
  receipt: 'success',
});

type Pairing = ReplaceDeps['pairing'];

function make(
  options: {
    persona?: PersonaData;
    world?: () => World;
    readers?: ChainReader[] | null;
    core?: Partial<VaultCore>;
    sheet?: ReplaceGuardianOutcome;
    pairing?: Partial<Pairing>;
    paired?: PairedState;
    sent?: SigningOutcome;
    verify?: VaultCore['verify'];
    /** Runs when the final transaction is assembled, so a test can let the chain move on from there. */
    onExec?: () => void;
  } = {},
) {
  const persona = createStore(options.persona ?? saveVault(emptyPersona, record));
  let now = 5_000_000;
  const world = options.world ?? before;
  const readers =
    options.readers === undefined ? [readerOf(world), readerOf(world)] : options.readers;
  const signed: unknown[] = [];
  const requested: unknown[] = [];
  const answered: unknown[] = [];
  const exec: unknown[] = [];
  const kept: unknown[] = [];
  const signer = fakeSigner(options.sent ?? { kind: 'signed', rawTransaction: '0x02aa' });
  const replaceCalls: unknown[] = [];
  const deps: ReplaceDeps = {
    chain: found,
    account: { signer: { kind: 'derived', index: 0 }, address: owner, name: 'Main' },
    access: accessWith(readers ?? []),
    vaultCore: {
      ...unavailableVaultCore,
      verify: options.verify ?? (() => ({ kind: 'protected' })),
      replaceGuardianMatching: (c, owners, modules, newOne, nonce, proposed) => {
        replaceCalls.push({ c, owners, modules, newOne, nonce, proposed });
        return { tx: proposed, after: { ...c, guardian: newOne, canceller: newCanceller } };
      },
      execCall: (tx, owners, signatures) => {
        exec.push({ tx, owners, signatures });
        options.onExec?.();
        return { to: safe, data: '0xe0ec', value: 0n };
      },
      ...options.core,
    },
    vaultSigner: {
      signReplaceGuardian: (request) => {
        signed.push(request);
        return Promise.resolve(
          options.sheet ?? {
            kind: 'signed',
            signature: ownerSignature,
            tx: replacementTx(request.safeNonce),
            after: { ...request.config, guardian: newGuardian, canceller: newCanceller },
          },
        );
      },
    },
    signer,
    persona,
    pairing: {
      paired: () => options.paired ?? pairedAfterPairing,
      pairRelease: (chainId, tx, signature) => {
        requested.push({ chainId, tx, signature });
        return Promise.resolve({ status: 'ok', parts: ['vgp1:1/2:a', 'vgp1:2/2:b'] });
      },
      pairReleaseAccept: (chainId, tx, parts) => {
        answered.push({ chainId, tx, parts });
        return Promise.resolve({ status: 'accepted', signature: guardianSignature });
      },
      pairReplaced: (chainId, vaultSafe, snapshot) => {
        kept.push({ chainId, vaultSafe, snapshot });
        return Promise.resolve({ status: 'ok' });
      },
      pairMove: () => Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:MOVE'] }),
      ...options.pairing,
    },
    nowMs: () => now,
    sleep: () => Promise.resolve(),
  };
  const controller = createReplaceController(deps);
  return {
    controller,
    persona,
    signed,
    requested,
    answered,
    exec,
    kept,
    signer,
    replaceCalls,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const failure = (
  reason: PairFailureReason,
): Promise<{ status: 'failed'; reason: PairFailureReason }> =>
  Promise.resolve({ status: 'failed', reason });

/** Runs the exchange as far as the guardian's answer, with the chain as it was when it was signed. */
async function waiting(t: ReturnType<typeof make>): Promise<void> {
  await t.controller.start();
}

describe('starting a replacement on the main phone', () => {
  it('signs the replacement the core builds from fresh reads and hands it to the old guardian', async () => {
    const t = make();
    await t.controller.start();
    // The core only checks the transaction the signer returned; it never builds one of its own.
    expect(t.replaceCalls).toEqual([
      {
        c: config,
        owners: [guardian, owner],
        modules: [canceller, delay],
        newOne: newGuardian,
        nonce: 7n,
        proposed: replacementTx(7n),
      },
    ]);
    expect(t.signed).toEqual([
      {
        signer: { kind: 'derived', index: 0 },
        config,
        owners: [guardian, owner],
        modules: [canceller, delay],
        newGuardian,
        safeNonce: 7n,
      },
    ]);
    expect(t.requested).toEqual([
      {
        chainId: '84532',
        tx: {
          safe,
          to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
          value: '0',
          data: 'abcd',
          operation: 'delegate_call',
          nonce: '7',
        },
        signature: ownerSignature,
      },
    ]);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'waiting',
      parts: ['vgp1:1/2:a', 'vgp1:2/2:b'],
      expiresAtMs: 5_000_000 + releaseWindowMs,
      guardianLabel: 'Pixel 8',
      newLabel: 'Pixel 9',
    });
  });

  it('is unavailable until the new guardian has paired, and signs nothing', async () => {
    const t = make({ paired: { peer, vaults: [] } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(t.signed).toEqual([]);
  });

  it('is unavailable on a phone that holds no vault, which is all a duress persona holds', async () => {
    const t = make({ persona: emptyPersona, paired: { peer: null, vaults: [], successor: null } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(t.signed).toEqual([]);
  });

  it('is unavailable when the pairing in force is not with the guardian the vault records', async () => {
    const other = { ...peer, peer: newCanceller };
    const t = make({ paired: { peer: other, vaults: [], successor } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(t.signed).toEqual([]);
  });

  it('is offline without two sources, and signs nothing', async () => {
    const t = make({ readers: null });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(t.signed).toEqual([]);
  });

  it('refuses to build on owners the two sources do not agree on', async () => {
    const stale = readerOf(() => ({ ...before(), owners: [owner, guardian] }));
    const t = make({ readers: [readerOf(before), stale] });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(t.signed).toEqual([]);
  });

  it('refuses a vault that is not the one the phones agreed on', async () => {
    const t = make({ verify: () => ({ kind: 'mismatch', field: 'owners' }) });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(t.signed).toEqual([]);
  });

  it.each([
    ['cancelled', { kind: 'cancelled' }, 'cancelled'],
    ['locked', { kind: 'locked' }, 'locked'],
    ['unavailable', { kind: 'unavailable' }, 'unavailable'],
  ] as const)('ends as %s when the signer says so', async (_name, sheet, reason) => {
    const t = make({ sheet });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason });
    expect(t.requested).toEqual([]);
  });

  it('shows why the signer blocked it', async () => {
    const t = make({ sheet: { kind: 'blocked', reasons: ['safe_not_paired'] } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({
      kind: 'failed',
      reason: 'blocked',
      reasons: ['safe_not_paired'],
    });
  });

  it('says what went wrong when the request for the old guardian cannot be made', async () => {
    const t = make({ pairing: { pairRelease: () => failure('plan_mismatch') } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
  });

  it("refuses a signed transaction the core does not rebuild from the chain's reads", async () => {
    const t = make({ core: { replaceGuardianMatching: () => null } });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(t.requested).toEqual([]);
  });

  it('refuses a vault whose canceller the signer reports differently from the core', async () => {
    const t = make({
      core: {
        replaceGuardianMatching: (c, _o, _m, newOne, _n, proposed) => ({
          tx: proposed,
          after: {
            ...c,
            guardian: newOne,
            canceller: '0x9999999999999999999999999999999999999999',
          },
        }),
      },
    });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(t.requested).toEqual([]);
  });

  it("stops when the new canceller's address already holds code, since the batch would revert", async () => {
    const t = make({ world: () => ({ ...before(), deployed: true }) });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.requested).toEqual([]);
  });

  it('ignores a second start while one is waiting', async () => {
    const t = make();
    await t.controller.start();
    await t.controller.start();
    expect(t.signed).toHaveLength(1);
  });
});

describe('finishing a replacement with the old guardian', () => {
  async function answered(t: ReturnType<typeof make>): Promise<void> {
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
  }

  it('sends both signatures in the Safe order and records the new guardian once the chain shows it', async () => {
    let state: World = before();
    const t = make({
      world: () => state,
      onExec: () => {
        state = ran();
      },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.exec).toEqual([
      {
        tx: replacementTx(7n),
        owners: [owner, guardian],
        signatures: [
          { signer: owner, signature: ownerSignature },
          { signer: guardian, signature: `0x${guardianSignature}` },
        ],
      },
    ]);
    // The signer gets the reads the core accepted, never a claim about the guardian or canceller.
    expect(t.kept).toEqual([
      { chainId: '84532', vaultSafe: safe, snapshot: expect.any(Array) as unknown },
    ]);
    expect(t.persona.get().vaults[0]).toMatchObject({
      config: after,
      guardianLabel: 'Pixel 9',
    });
    expect(t.controller.state.get().stage).toEqual({
      kind: 'done',
      guardianLabel: 'Pixel 9',
      handover: ['vgp1:1/1:MOVE'],
    });
  });

  it('is done without a handover frame when the signer cannot make one, and keeps the vault code pending', async () => {
    let state: World = before();
    const t = make({
      world: () => state,
      onExec: () => {
        state = ran();
      },
      pairing: { pairMove: () => failure('not_available') },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'done',
      guardianLabel: 'Pixel 9',
      handover: null,
    });
    expect(t.persona.get().vaults[0]?.config.guardian).toBe(newGuardian);
    // The Vault screen shows the code again from this flag, so a failure here is not a dead end.
    expect(t.persona.get().vaults[0]?.handoverPending).toBe(true);
  });

  it.each(['bad_signature', 'commit_mismatch'] as const)(
    "keeps waiting when the scan is not the guardian's answer for this request (%s)",
    async (reason) => {
      const t = make({ pairing: { pairReleaseAccept: () => failure(reason) } });
      await waiting(t);
      await t.controller.accept(['vgp1:1/1:WRONG']);
      expect(t.controller.state.get().stage.kind).toBe('waiting');
      expect(t.controller.state.get().notice).toBe('tampered');
      expect(t.exec).toEqual([]);
    },
  );

  it('keeps waiting when the scan is not a whole frame', async () => {
    const t = make({ pairing: { pairReleaseAccept: () => failure('incomplete') } });
    await waiting(t);
    await t.controller.accept(['vgp1:1/2:HALF']);
    expect(t.controller.state.get().stage.kind).toBe('waiting');
    expect(t.controller.state.get().notice).toBe('unreadable');
  });

  it('expires when the old guardian does not answer in time, as it also does when it declines or is lost', async () => {
    const t = make();
    await waiting(t);
    t.advance(releaseWindowMs);
    t.controller.expireIfDue();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'expired' });
    await t.controller.accept(['vgp1:1/1:LATE']);
    expect(t.exec).toEqual([]);
  });

  it('refuses an answer that comes after the window, without asking the signer', async () => {
    const t = make();
    await waiting(t);
    t.advance(releaseWindowMs + 1);
    await t.controller.accept(['vgp1:1/1:LATE']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'expired' });
    expect(t.exec).toEqual([]);
  });

  it('refuses to send when the vault moved on after the request was signed', async () => {
    let state: World = before();
    const t = make({ world: () => state });
    await waiting(t);
    state = { ...before(), nonce: 8n };
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.exec).toEqual([]);
  });

  it('refuses to send when the owners or modules are no longer the ones it was built from', async () => {
    for (const changed of [
      { owners: [owner, guardian] },
      { modules: [delay, canceller] },
    ] as const) {
      let state: World = before();
      const t = make({ world: () => state });
      await waiting(t);
      state = { ...before(), ...changed };
      await t.controller.accept(['vgp1:1/1:ANSWER']);
      expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
      expect(t.exec).toEqual([]);
    }
  });

  it('is offline when the chain cannot be read at the moment of sending', async () => {
    let up = true;
    const flaky = (): ChainReader =>
      readerOf(before, {
        call: (to, data) =>
          up ? readerOf(before).call(to, data) : Promise.reject(new Error('down')),
      });
    const t = make({ readers: [flaky(), flaky()] });
    await waiting(t);
    up = false;
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('refuses a set of signatures the core will not assemble', async () => {
    const t = make({ core: { execCall: () => null } });
    await answered(t);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'tampered' });
  });

  it.each([
    ['would-fail', 'would-fail'],
    ['short-of-fee', 'short-of-fee'],
    ['cancelled', 'cancelled'],
    ['locked', 'locked'],
  ] as const)(
    'ends as %s when the final transaction cannot go out that way',
    async (_n, reason) => {
      const sent: SigningOutcome =
        reason === 'cancelled' || reason === 'locked'
          ? { kind: reason }
          : { kind: 'signed', rawTransaction: '0x02aa' };
      const readers =
        reason === 'would-fail'
          ? [
              readerOf(before, {
                estimateGas: () => Promise.reject(new Error('execution reverted')),
              }),
              readerOf(before, {
                estimateGas: () => Promise.reject(new Error('execution reverted')),
              }),
            ]
          : reason === 'short-of-fee'
            ? [
                readerOf(before, { balance: () => Promise.resolve(0n) }),
                readerOf(before, { balance: () => Promise.resolve(0n) }),
              ]
            : undefined;
      const t = make({ sent, ...(readers === undefined ? {} : { readers }) });
      await answered(t);
      expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason });
      expect(t.kept).toEqual([]);
    },
  );

  it('ends as failed when no node takes the transaction', async () => {
    const down = (): ChainReader =>
      readerOf(before, { broadcast: () => Promise.reject(new Error('rejected')) });
    const t = make({ readers: [down(), down()] });
    await answered(t);
    expect(t.controller.state.get().stage.kind).toBe('failed');
    expect(t.persona.get().vaults[0]?.config.guardian).toBe(guardian);
  });

  it('records nothing when the replacement was mined and reverted', async () => {
    let state: World = before();
    const t = make({
      world: () => state,
      onExec: () => {
        state = { ...before(), nonce: 8n, receipt: 'reverted' };
      },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'reverted' });
    expect(t.kept).toEqual([]);
    expect(t.persona.get().vaults[0]?.config.guardian).toBe(guardian);
  });

  it('does not end on one source saying reverted while the other has no receipt yet', async () => {
    let state: World = before();
    const world = () => state;
    const t = make({
      world,
      readers: [readerOf(world), readerOf(world, { receipt: () => Promise.resolve(null) })],
      onExec: () => {
        state = { ...before(), nonce: 8n, receipt: 'reverted' };
      },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unconfirmed' });
    expect(t.kept).toEqual([]);
  });

  it('fails closed when the chain shows a different result than the new guardian, and records nothing', async () => {
    let state: World = before();
    const t = make({
      world: () => state,
      onExec: () => {
        state = { ...ran(), owners: [owner, guardian] };
      },
      verify: (c) =>
        c.guardian === newGuardian ? { kind: 'mismatch', field: 'owners' } : { kind: 'protected' },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'different' });
    expect(t.kept).toEqual([]);
    expect(t.persona.get().vaults[0]?.config).toEqual(config);
  });

  it('is unconfirmed, not failed, when the chain never shows the transaction', async () => {
    const t = make();
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unconfirmed' });
    expect(t.kept).toEqual([]);
  });

  it('does not touch the record when the signer will not apply the pin', async () => {
    let state: World = before();
    const t = make({
      world: () => state,
      onExec: () => {
        state = ran();
      },
      pairing: { pairReplaced: () => failure('plan_mismatch') },
    });
    await waiting(t);
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'refused' });
    expect(t.persona.get().vaults[0]?.config).toEqual(config);
  });
});

describe('leaving a replacement', () => {
  it('drops a request that is still waiting, and an answer that comes later is ignored', async () => {
    const t = make();
    await waiting(t);
    t.controller.cancel();
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
    await t.controller.accept(['vgp1:1/1:ANSWER']);
    expect(t.exec).toEqual([]);
  });

  it('clears a finished attempt so another can start', async () => {
    const t = make({ sheet: { kind: 'cancelled' } });
    await t.controller.start();
    t.controller.dismiss();
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
  });
});

describe('a replacement that ran while the app was away', () => {
  it('is finished from the chain, without signing again', async () => {
    const t = make({
      world: ran,
      verify: (c) =>
        c.guardian === newGuardian ? { kind: 'protected' } : { kind: 'mismatch', field: 'owners' },
    });
    await t.controller.start();
    expect(t.signed).toEqual([]);
    // The signer gets the reads the core accepted, never a claim about the guardian or canceller.
    expect(t.kept).toEqual([
      { chainId: '84532', vaultSafe: safe, snapshot: expect.any(Array) as unknown },
    ]);
    expect(t.persona.get().vaults[0]?.config.guardian).toBe(newGuardian);
    expect(t.controller.state.get().stage.kind).toBe('done');
  });

  it('is a mismatch when the chain shows neither the old vault nor the new one', async () => {
    const t = make({ verify: () => ({ kind: 'mismatch', field: 'owners' }) });
    await t.controller.start();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(t.signed).toEqual([]);
    expect(t.kept).toEqual([]);
  });
});

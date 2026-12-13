import {
  concatHex,
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  pad,
  type Address,
  type Hex,
} from 'viem';

import type { PairedState, ReleaseReadResult } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import { sameSafeTx, type ReplaceGuardianRequest, type SafeTxFields } from '../signing/native';
import type { VaultCore } from '../vaults/core';
import { safeAbi, safeSentinel } from '../vaults/safeAbi';
import type { VaultConfig } from '../vaults/types';
import { createGuardianRelease } from './release';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const incoming: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const batch: Address = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const config: VaultConfig = {
  chainId: 84532,
  safe,
  delay,
  canceller,
  owner,
  guardian: own,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
};
const paired: PairedState = {
  peer: {
    role: 'guardian',
    own,
    peer: owner,
    peerLabel: 'iPhone 15',
    chainId: '84532',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
    createdAt: '1765000000',
  },
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: own, owner }],
};

const owners: readonly Address[] = [owner, own];
const modules: readonly Address[] = [delay, canceller];
const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);
const selector = '0xe318b52b';

/** What the core builds for these reads: the batch is stood in for by one swapOwner call. */
const swap = (to: Address, extra: Hex = '0x'): Hex =>
  concatHex([selector, pad(owner), pad(own), pad(to), extra]);
const built = (newGuardian: Address, nonce: bigint): SafeTxFields => ({
  chainId: 84532,
  safe,
  to: batch,
  value: 0n,
  data: swap(newGuardian),
  operation: 'delegate_call',
  nonce,
});

const asked = (data: Hex, nonce = 7n): ReleaseReadResult => ({
  status: 'read',
  chainId: '84532',
  hash: 'ab'.repeat(32),
  safeTx: {
    safe,
    to: batch,
    value: '0',
    data: data.slice(2),
    operation: 'delegate_call',
    nonce: String(nonce),
  },
});

interface Chain {
  owners: readonly Address[];
  modules: readonly Address[];
  nonce: bigint;
  /** Whether the canceller the replacement deploys already holds code. */
  deployed?: boolean;
}

function make(
  options: {
    request?: ReleaseReadResult;
    chain?: () => Chain;
    sign?: (request: ReplaceGuardianRequest) => ReturnType<GuardianSigner['signReplaceGuardian']>;
  } = {},
) {
  const world = options.chain ?? ((): Chain => ({ owners, modules, nonce: 7n }));
  const getOwners = encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' });
  const getModules = encodeFunctionData({
    abi: safeAbi,
    functionName: 'getModulesPaginated',
    args: [safeSentinel, 10n],
  });
  const getNonce = encodeFunctionData({ abi: safeAbi, functionName: 'nonce' });
  const reader = () =>
    fakeReader('https://a.example', {
      head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
      code: () => Promise.resolve(world().deployed === true ? '0x6080' : '0x'),
      call: (to, data) => {
        const now = world();
        if (to !== safe) return Promise.reject(new Error('reverted'));
        if (data === getOwners) {
          return Promise.resolve(
            encodeFunctionResult({
              abi: safeAbi,
              functionName: 'getOwners',
              result: [...now.owners],
            }),
          );
        }
        if (data === getModules) {
          return Promise.resolve(
            encodeFunctionResult({
              abi: safeAbi,
              functionName: 'getModulesPaginated',
              result: [[...now.modules], safeSentinel],
            }),
          );
        }
        if (data === getNonce) return Promise.resolve(word(now.nonce));
        return Promise.reject(new Error('reverted'));
      },
    });
  const core: Partial<VaultCore> = {
    verify: () => ({ kind: 'protected' }),
    // The core accepts the owner's transaction only if it is what it builds from these reads.
    replaceGuardianMatching: (_config, seenOwners, seenModules, newGuardian, nonce, proposed) =>
      seenOwners.join() === owners.join() &&
      seenModules.join() === modules.join() &&
      sameSafeTx(built(newGuardian, nonce), proposed)
        ? {
            tx: proposed,
            after: {
              ...config,
              guardian: newGuardian,
              canceller: '0x4444444444444444444444444444444444444444',
            },
          }
        : null,
  };
  const signed: ReplaceGuardianRequest[] = [];
  const plain: unknown[] = [];
  const answered: unknown[] = [];
  const controller = createGuardianRelease({
    chain: found,
    account: { signer: { kind: 'derived', index: 0 }, address: own, name: 'Guardian' },
    access: accessWith([reader(), reader()]),
    vaultCore: { ...unavailableVaultCore, ...core },
    vaultSigner: {
      signSafeTx: (request) => {
        plain.push(request);
        return Promise.resolve({ kind: 'unavailable' });
      },
      signReplaceGuardian: (request) => {
        signed.push(request);
        return options.sign === undefined
          ? Promise.resolve({
              kind: 'signed',
              signature: `0x${'22'.repeat(65)}`,
              tx: request.proposed ?? built(request.newGuardian, request.safeNonce),
              after: { ...request.config, guardian: request.newGuardian },
            })
          : options.sign(request);
      },
    },
    paired: () => paired,
    pairing: {
      pairReleaseRead: () => Promise.resolve(options.request ?? asked(swap(incoming))),
      pairReleaseAnswer: (chainId, tx, signature) => {
        answered.push({ chainId, tx, signature });
        return Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:answer'] });
      },
    },
  });
  return { controller, signed, plain, answered };
}

type GuardianSigner = Parameters<typeof createGuardianRelease>[0]['vaultSigner'];

const stage = (t: ReturnType<typeof make>) => t.controller.state.get().stage;

describe('a replacement arriving on the guardian being replaced', () => {
  it('shows who takes its place, rebuilt from fresh reads of the vault', async () => {
    const t = make();
    await t.controller.receive(['x']);
    expect(stage(t)).toEqual({
      kind: 'review',
      peerLabel: 'iPhone 15',
      hash: `0x${'ab'.repeat(32)}`,
      replacement: { newGuardian: incoming },
    });
    expect(t.signed).toEqual([]);
  });

  it('signs it as a guardian replacement, not as a plain Safe transaction', async () => {
    const t = make();
    await t.controller.receive(['x']);
    await t.controller.approve();
    expect(t.signed).toEqual([
      {
        signer: { kind: 'derived', index: 0 },
        config,
        owners,
        modules,
        newGuardian: incoming,
        safeNonce: 7n,
        proposed: built(incoming, 7n),
      },
    ]);
    expect(t.plain).toEqual([]);
    expect(stage(t)).toEqual({ kind: 'answered', parts: ['vgp1:1/1:answer'] });
  });

  it('refuses a batch that also adds an owner or changes the threshold', async () => {
    const extras: Hex[] = [
      // addOwnerWithThreshold(address,uint256) after the swap
      concatHex(['0x0d582f13', pad(incoming), word(1n)]),
      // changeThreshold(uint256)
      concatHex(['0x694e80c3', word(1n)]),
    ];
    for (const extra of extras) {
      const t = make({ request: asked(swap(incoming, extra)) });
      await t.controller.receive(['x']);
      expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
      expect(t.signed).toEqual([]);
    }
  });

  it('refuses a batch that swaps in two owners, or none it can read', async () => {
    const twice = concatHex([swap(incoming), selector, pad(owner), pad(own), pad(incoming)]);
    for (const data of [
      twice,
      concatHex(['0x694e80c3', word(1n)]),
      concatHex([selector, '0x1234']),
    ]) {
      const t = make({ request: asked(data) });
      await t.controller.receive(['x']);
      expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
    }
  });

  it('refuses a replacement that keeps this phone, names the owner, or names nobody', async () => {
    for (const named of [own, owner, '0x0000000000000000000000000000000000000000' as Address]) {
      const t = make({ request: asked(swap(named)) });
      await t.controller.receive(['x']);
      expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
      expect(t.signed).toEqual([]);
    }
  });

  it('refuses an address that is not clean in its word', async () => {
    const dirty = concatHex([
      selector,
      pad(owner),
      pad(own),
      `0xff${'00'.repeat(11)}${incoming.slice(2)}`,
    ]);
    const t = make({ request: asked(dirty) });
    await t.controller.receive(['x']);
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
  });

  it('refuses a request built from owners the chain does not show', async () => {
    const t = make({
      chain: () => ({ owners: [owner, incoming], modules, nonce: 7n }),
      request: asked(swap(incoming)),
    });
    await t.controller.receive(['x']);
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
  });

  it('refuses a replacement whose transaction number the vault has passed', async () => {
    const t = make({ chain: () => ({ owners, modules, nonce: 8n }) });
    await t.controller.receive(['x']);
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'stale' });
  });

  it('does not sign if the owners or modules changed while the screen was open', async () => {
    let moved = false;
    const t = make({
      chain: () => ({ owners: moved ? [own, owner] : owners, modules, nonce: 7n }),
    });
    await t.controller.receive(['x']);
    moved = true;
    await t.controller.approve();
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.signed).toEqual([]);
  });

  it('answers a replacement once', async () => {
    const t = make();
    await t.controller.receive(['x']);
    await t.controller.approve();
    await t.controller.approve();
    expect(t.signed).toHaveLength(1);
    expect(t.answered).toHaveLength(1);
  });

  it('will not sign a replacement whose canceller address already holds code', async () => {
    const t = make({ chain: () => ({ owners, modules, nonce: 7n, deployed: true }) });
    await t.controller.receive(['x']);
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.signed).toEqual([]);
  });

  it("reads the canceller's address again at approval and stops if it was taken meanwhile", async () => {
    let deployed = false;
    const t = make({ chain: () => ({ owners, modules, nonce: 7n, deployed }) });
    await t.controller.receive(['x']);
    expect(stage(t).kind).toBe('review');
    deployed = true;
    await t.controller.approve();
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.signed).toEqual([]);
  });

  it("answers only if the signer signed the owner's exact transaction", async () => {
    const t = make({
      sign: (request) =>
        Promise.resolve({
          kind: 'signed',
          signature: `0x${'22'.repeat(65)}`,
          tx: { ...built(incoming, 7n), data: swap(incoming, '0x00') },
          after: { ...request.config, guardian: incoming },
        }),
    });
    await t.controller.receive(['x']);
    await t.controller.approve();
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'tampered' });
    expect(t.answered).toEqual([]);
  });

  it('keeps the core reasons when the sheet blocks the replacement', async () => {
    const t = make({ sign: () => Promise.resolve({ kind: 'blocked', reasons: ['x'] }) });
    await t.controller.receive(['x']);
    await t.controller.approve();
    expect(stage(t)).toEqual({ kind: 'failed', reason: 'blocked', reasons: ['x'] });
  });
});

import {
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  type Address,
  type Hex,
} from 'viem';

import type { PairedState, PairForgetResult, PairStepResult } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import { emptyPersona, saveVault } from '../store/persona';
import { createStore } from '../store/store';
import { delayAbi } from '../vaults/delayAbi';
import { safeAbi, safeSentinel } from '../vaults/safeAbi';
import type { VaultCore } from '../vaults/core';
import type { VaultRecord } from '../vaults/types';
import { createGuardianController } from './controller';

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const incoming: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const newCanceller: Address = '0x4444444444444444444444444444444444444444';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const peer = {
  role: 'guardian',
  own,
  peer: main,
  peerLabel: 'iPhone 15',
  chainId: '84532',
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
  createdAt: '1765000000',
} as const;
const pinned: PairedState = {
  peer,
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: own, owner: main }],
};
const forgotten: PairedState = { peer, vaults: [] };
// The signer keeps a handed-over vault with the new guardian on its pin, so it can refuse to sign for it.
const handedOver: PairedState = {
  peer,
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: incoming, owner: main }],
};

const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay,
    canceller,
    owner: main,
    guardian: own,
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'iPhone 15',
  createdBlock: 95n,
  createdAtMs: 1,
  watchedAtMs: 2,
  queuedHere: [],
  tested: false,
};

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

/** The chain after the replacement ran: the main phone and the new guardian, and the new canceller. */
function replacedChain(modules: readonly Address[] = [delay, newCanceller]) {
  const owners = encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' });
  const list = encodeFunctionData({
    abi: safeAbi,
    functionName: 'getModulesPaginated',
    args: [safeSentinel, 10n],
  });
  const cooldown = encodeFunctionData({ abi: delayAbi, functionName: 'txCooldown' });
  const expiration = encodeFunctionData({ abi: delayAbi, functionName: 'txExpiration' });
  return () =>
    fakeReader('https://a.example', {
      head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
      call: (to, data) => {
        if (to === safe && data === owners) {
          return Promise.resolve(
            encodeFunctionResult({
              abi: safeAbi,
              functionName: 'getOwners',
              result: [main, incoming],
            }),
          );
        }
        if (to === safe && data === list) {
          return Promise.resolve(
            encodeFunctionResult({
              abi: safeAbi,
              functionName: 'getModulesPaginated',
              result: [[...modules], safeSentinel],
            }),
          );
        }
        if (to === delay && data === cooldown) return Promise.resolve(word(86_400n));
        if (to === delay && data === expiration) return Promise.resolve(word(604_800n));
        return Promise.reject(new Error('execution reverted'));
      },
    });
}

function make(
  options: {
    paired?: PairedState;
    stored?: boolean;
    core?: Partial<VaultCore>;
    reader?: () => ChainReader;
    forget?: () => Promise<PairStepResult>;
    forgetVault?: PairForgetResult;
  } = {},
) {
  const persona = createStore(
    options.stored === false ? emptyPersona : saveVault(emptyPersona, record),
  );
  const kept: unknown[] = [];
  const dropped: { chainId: string; safe: string }[] = [];
  const read = options.reader ?? replacedChain();
  const controller = createGuardianController({
    chain: found,
    account: { signer: { kind: 'derived', index: 0 }, address: own, name: 'Guardian' },
    access: accessWith([read(), read()]),
    vaultCore: {
      ...unavailableVaultCore,
      verify: (config) =>
        config.guardian === own ? { kind: 'mismatch', field: 'owners' } : { kind: 'protected' },
      ...options.core,
    },
    signer: fakeSigner({ kind: 'cancelled' }),
    persona,
    paired: () => options.paired ?? pinned,
    loadQueue: () => Promise.resolve({ kind: 'unavailable' }),
    readDelay: () => Promise.resolve(null),
    vaultWatch: () => Promise.resolve(true),
    nowMs: () => 5_000,
    sleep: () => Promise.resolve(),
    forgetVault: (chainId, safeAddress) => {
      dropped.push({ chainId, safe: safeAddress });
      return Promise.resolve(options.forgetVault ?? { status: 'forgotten' });
    },
    replaced: (chainId, safeAddress, snapshot) => {
      kept.push({ chainId, safe: safeAddress, snapshot });
      return options.forget === undefined ? Promise.resolve({ status: 'ok' }) : options.forget();
    },
  });
  return { controller, persona, kept, dropped };
}

describe('the guardian that was replaced', () => {
  it('shows it is no longer the guardian once the chain names another and the signer lets the vault go', async () => {
    const t = make();
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'replaced' });
    // The signer is handed the reads, not a claim about who the guardian is: its core decides.
    expect(t.kept).toEqual([{ chainId: '84532', safe, snapshot: expect.any(Array) as unknown }]);
    expect(t.controller.state.get().queue).toBeNull();
  });

  it('stays on that screen after the signer has dropped the vault, as long as the chain agrees', async () => {
    const t = make({ paired: forgotten });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'replaced' });
    expect(t.kept).toEqual([]);
  });

  it('treats a pin that names another guardian as a vault this phone no longer guards', async () => {
    const t = make({ paired: handedOver });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'replaced' });
    expect(t.kept).toEqual([]);
  });

  it('keeps the alarm when the signer did not stage the change, as when someone else swapped the guardian', async () => {
    const t = make({
      forget: () => Promise.resolve({ status: 'failed', reason: 'plan_mismatch' }),
    });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(t.persona.get().vaults).toHaveLength(1);
  });

  it('does not take a vault that merely stopped matching for a replacement', async () => {
    const t = make({ reader: replacedChain([delay]) });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(t.kept).toEqual([]);
  });

  it('does not take a vault the core does not accept after the change for a replacement', async () => {
    const t = make({ core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) } });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(t.kept).toEqual([]);
  });

  it('is not paired, and says nothing about a replacement, with no record and no pin', async () => {
    const t = make({ paired: forgotten, stored: false });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'not-paired' });
  });

  it('does not decide while the chain cannot be read', async () => {
    const t = make({ paired: forgotten, reader: () => fakeReader('https://a.example') });
    await t.controller.load();
    expect(t.controller.state.get().stage).toEqual({ kind: 'not-paired' });
  });

  it('forgets the vault when the user says so, and goes back to having nothing to watch', async () => {
    const t = make({ paired: forgotten });
    await t.controller.load();
    await t.controller.forget();
    expect(t.persona.get().vaults).toEqual([]);
    expect(t.controller.state.get().stage).toEqual({ kind: 'not-paired' });
  });

  it('asks the signer to drop its pin for the vault it holds, and only then clears the record', async () => {
    const t = make({ paired: handedOver });
    await t.controller.load();
    await t.controller.forget();
    expect(t.dropped).toEqual([{ chainId: '84532', safe }]);
  });

  it('keeps the vault when the user declines in the signer window or the PIN is refused', async () => {
    const t = make({ paired: handedOver, forgetVault: { status: 'declined' } });
    await t.controller.load();
    await t.controller.forget();
    expect(t.persona.get().vaults).toHaveLength(1);
    expect(t.controller.state.get().stage).toEqual({ kind: 'replaced' });
    expect(t.controller.state.get().notice).toBeNull();
  });

  it('says it failed and keeps the vault when the signer could not drop it', async () => {
    const t = make({
      paired: handedOver,
      forgetVault: { status: 'failed', reason: 'locked' },
    });
    await t.controller.load();
    await t.controller.forget();
    expect(t.persona.get().vaults).toHaveLength(1);
    expect(t.controller.state.get().notice).toEqual({ kind: 'failed' });
  });

  it('clears the record without asking the signer when it holds no pin for the vault', async () => {
    const t = make({ paired: forgotten });
    await t.controller.load();
    await t.controller.forget();
    expect(t.dropped).toEqual([]);
    expect(t.persona.get().vaults).toEqual([]);
  });
});

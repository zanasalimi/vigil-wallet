import type { Address } from 'viem';

import { decodeDelayCall } from '../../test/fakes/delay';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains, type SupportedChain } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { VaultSigner } from '../signing/native';
import { emptyPersona, saveVault, setPendingVault, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { createVaultController, type VaultControllerDeps } from './controller';
import type { QueueLoad } from './queue';
import * as slots from './slots';
import type { VaultCore } from './core';
import type { PendingVault, VaultRecord } from './types';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const found = supportedChains.find((entry) => entry.id === 84532);
if (found === undefined) throw new Error('fixture chain missing');
const chain: SupportedChain = found;

const config = {
  chainId: 84532,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  owner,
  guardian,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
} as const;

const record: VaultRecord = {
  config,
  guardianLabel: 'Sara',
  createdBlock: 9n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

function reader(overrides: Partial<ChainReader> = {}): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    transactionCount: () => Promise.resolve(0),
    balance: () => Promise.resolve(10n ** 18n),
    broadcast: () => Promise.resolve('0x01'),
    receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    ...overrides,
  });
}

function make(
  options: {
    core?: Partial<VaultCore>;
    persona?: PersonaData;
    outcome?: Awaited<ReturnType<VaultSigner['createVault']>>;
    balanceWei?: bigint;
    readers?: ChainReader[];
    vaultQueue?: VaultControllerDeps['vaultQueue'];
    signer?: Parameters<typeof fakeSigner>[0];
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  } = {},
) {
  const spent: string[] = [];
  const persona = createStore(options.persona ?? emptyPersona);
  const watched: unknown[] = [];
  const sent = { signed: 0, broadcast: 0 };
  const seenAtSigning: PendingVault[][] = [];
  const deps: VaultControllerDeps = {
    chain,
    account: { signer: { kind: 'derived', index: 0 }, address: owner, name: 'Account 1' },
    access: accessWith(
      options.readers ??
        [0, 1].map(() =>
          reader({
            balance: () => Promise.resolve(options.balanceWei ?? 10n ** 18n),
            broadcast: () => {
              sent.broadcast += 1;
              return Promise.resolve('0x01');
            },
          }),
        ),
    ),
    vaultCore: {
      ...unavailableVaultCore,
      plan: () => ({ ok: true, config, gasReserve: 5n, gasLimit: 100n }),
      verify: () => ({ kind: 'protected' }),
      ...options.core,
    },
    vaultSigner: {
      signSafeTx: () => Promise.resolve({ kind: 'unavailable' }),
      signReplaceGuardian: () => Promise.resolve({ kind: 'unavailable' }),
      createVault: () => {
        sent.signed += 1;
        seenAtSigning.push([...persona.get().pendingVaults]);
        return Promise.resolve(options.outcome ?? { kind: 'signed', rawTransaction: '0x02aa' });
      },
    },
    signer: fakeSigner(options.signer ?? { kind: 'cancelled' }),
    persona,
    vaultQueue: options.vaultQueue ?? (() => Promise.resolve({ ok: false, reason: 'unavailable' })),
    vaultWatch: (vault) => {
      watched.push(vault);
      return Promise.resolve(true);
    },
    randomSalt: () => `0x${'01'.repeat(32)}`,
    nowMs: () => 5_000,
    sleep: options.sleep ?? (() => Promise.resolve()),
    ...(options.random === undefined ? {} : { random: options.random }),
    onSetupFailed: () => {
      spent.push('failed');
    },
    onSetupVerified: (config) => {
      spent.push(`verified:${config.safe}`);
    },
  };
  return { controller: createVaultController(deps), persona, watched, sent, seenAtSigning, spent };
}

describe('vault controller', () => {
  it('starts with no vault when the persona has none', () => {
    expect(make().controller.state.get().stage).toEqual({ kind: 'none' });
  });

  it('opens on the stored vault', () => {
    const { controller } = make({ persona: saveVault(emptyPersona, record) });
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
    expect(controller.state.get().record).toEqual(record);
  });

  it('saves the vault and asks the server to watch it only once the chain proves it', async () => {
    const { controller, persona, watched } = make();
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
    expect(persona.get().vaults).toHaveLength(1);
    expect(persona.get().vaults[0]?.createdBlock).toBe(9n);
    expect(persona.get().vaults[0]?.watchedAtMs).toBe(5_000);
    expect(watched).toHaveLength(1);
  });

  it('keeps nothing and shows the mismatch when the chain differs from the plan', async () => {
    const { controller, persona, watched } = make({
      core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) },
    });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(persona.get().vaults).toEqual([]);
    expect(watched).toEqual([]);
  });

  it('returns to the start with a notice when the sheet is cancelled', async () => {
    const { controller, persona } = make({ outcome: { kind: 'cancelled' } });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(controller.state.get().notice).toEqual({ kind: 'cancelled' });
    expect(persona.get().vaults).toEqual([]);
  });

  it('shows the exact shortfall when the account cannot fund the setup', async () => {
    const { controller } = make({ balanceWei: 1n });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(controller.state.get().notice?.kind).toBe('short-of-funds');
  });

  it('previews the guardian gas reserve from the core plan', () => {
    const { controller } = make();
    expect(controller.reserveFor(guardian, 24)).toBe(5n);
  });

  it('has no preview when the core refuses the plan', () => {
    const { controller } = make({ core: { plan: () => ({ ok: false, reason: 'same-owner' }) } });
    expect(controller.reserveFor(owner, 24)).toBeNull();
  });

  it('reads the guardian balance and the core floor for it at the next fee cap', async () => {
    const seen: bigint[] = [];
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      core: {
        guardianGasFloor: (_chainId, fee) => {
          seen.push(fee);
          return 7n;
        },
      },
    });
    await controller.refresh();
    // Twice the base fee (1_000) plus the tip (10).
    expect(seen).toEqual([2_010n]);
    expect(controller.state.get().guardianBalance).toBe(10n ** 18n);
    expect(controller.state.get().guardianGasFloor).toBe(7n);
  });

  it('has no floor when the core cannot price it, so no warning is claimed', async () => {
    const { controller } = make({ persona: saveVault(emptyPersona, record) });
    await controller.refresh();
    expect(controller.state.get().guardianGasFloor).toBeNull();
  });

  it('reads every vault slot, the empty ones from pad vaults, whether or not it has a vault', async () => {
    const asked: number[] = [];
    for (const persona of [emptyPersona, saveVault(emptyPersona, record)]) {
      let count = 0;
      const delayReader = reader({
        call: () => Promise.resolve(`0x${'5'.padStart(64, '0')}` as const),
      });
      const { controller } = make({
        persona,
        readers: [delayReader, delayReader],
        vaultQueue: () => {
          count += 1;
          return Promise.resolve({ ok: false, reason: 'unavailable' });
        },
      });
      await controller.refresh();
      asked.push(count);
    }
    expect(asked).toEqual([4, 4]);
  });

  it('shows its own vault as soon as it is read, while the pad vaults after it are still read', async () => {
    const padReads = Promise.withResolvers<`0x${string}`>();
    const slotReader = reader({
      call: (to) =>
        to.toLowerCase() === config.delay.toLowerCase()
          ? Promise.reject(new Error('not needed here'))
          : padReads.promise,
    });
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      readers: [slotReader, slotReader],
      // Keeps the shuffled order as given, so the own vault is read first.
      random: () => 0.999,
    });
    const done = controller.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.state.get()).toMatchObject({
      loading: false,
      queue: { kind: 'unavailable' },
    });
    padReads.resolve(`0x${'0'.repeat(64)}`);
    await done;
  });

  it('shows what is waiting while the past withdrawals are still proven, keeping the shown past', async () => {
    const state = { txNonce: 6n, queueNonce: 6n, cooldown: 1n, expiration: 1n, headTimestamp: 1n };
    const shown: QueueLoad = {
      kind: 'ok',
      state: { ...state, txNonce: 5n },
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: [],
      historyComplete: true,
    };
    const waiting: QueueLoad = { ...shown, state, historyComplete: false };
    const history = Promise.withResolvers<slots.SlotRead[]>();
    const spy = jest
      .spyOn(slots, 'readSlots')
      .mockImplementationOnce((_deps, _pair, _chain, _real, _random, onReal) => {
        const first: slots.SlotRead = {
          record,
          queue: shown,
          balance: { kind: 'unavailable' },
          fees: { kind: 'unavailable' },
        };
        onReal?.(first);
        return Promise.resolve([first]);
      })
      .mockImplementationOnce((_deps, _pair, _chain, _real, _random, _onReal, onWaiting) => {
        onWaiting?.(record, waiting);
        return history.promise;
      });
    const { controller } = make({ persona: saveVault(emptyPersona, record) });
    await controller.refresh();
    const next = controller.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.state.get().queue).toMatchObject({
      kind: 'ok',
      state: { txNonce: 6n },
      historyComplete: true,
    });
    history.resolve([]);
    await next;
    spy.mockRestore();
  });

  it('refuses a vault beyond the slots a phone has', async () => {
    let persona = emptyPersona;
    for (const index of [1, 2, 3, 4]) {
      persona = saveVault(persona, {
        ...record,
        config: { ...config, safe: `0x${String(index).repeat(40)}` },
      });
    }
    const { controller, sent } = make({ persona });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().notice).toEqual({ kind: 'full' });
    expect(sent.signed).toBe(0);
  });

  it('follows the stored vault when the guardian is replaced while the tab is open', () => {
    const { controller, persona } = make({ persona: saveVault(emptyPersona, record) });
    const successor = '0x1111111111111111111111111111111111111112' as const;
    persona.set((data) =>
      saveVault(data, {
        ...record,
        config: { ...config, guardian: successor },
        guardianLabel: 'Noor',
        handoverPending: true,
      }),
    );
    expect(controller.state.get().record?.handoverPending).toBe(true);
    expect(controller.state.get().record?.guardianLabel).toBe('Noor');
  });

  it('does not touch the shown vault when the stored one is unchanged', () => {
    const { controller, persona } = make({ persona: saveVault(emptyPersona, record) });
    const shown = controller.state.get();
    persona.set((data) => ({ ...data, historyNoteSeen: true }));
    expect(controller.state.get()).toBe(shown);
  });

  it('marks the vault tested', () => {
    const { controller, persona } = make({ persona: saveVault(emptyPersona, record) });
    controller.markTested();
    expect(persona.get().vaults[0]?.tested).toBe(true);
    expect(controller.state.get().record?.tested).toBe(true);
  });
});

describe('vault operations', () => {
  it('reads the vault again once a queued withdrawal is mined, so it shows up', async () => {
    let reads = 0;
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      signer: { kind: 'signed', rawTransaction: '0x02aa' },
      readers: [0, 1].map(() =>
        reader({
          estimateGas: () => Promise.resolve(100_000n),
          feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
          l1Fee: () => Promise.resolve(1n),
          call: () => {
            reads += 1;
            return Promise.reject(new Error('not needed here'));
          },
        }),
      ),
      core: {
        queueCall: () => ({ to: config.delay, data: '0xabcd', value: 0n }),
        itemHash: () => `0x${'ab'.repeat(32)}`,
      },
    });
    await controller.queue({ to: owner, value: 1n, data: '0x', operation: 0 });
    expect(controller.state.get().notice).toMatchObject({ kind: 'sent', what: 'queue' });
    expect(reads).toBeGreaterThan(0);
  });

  it('reads again while the nodes still answer from before the withdrawal was mined', async () => {
    // The node behind the receipt is not always the one that answers the next read.
    let mined = false;
    const word = (value: bigint): `0x${string}` => `0x${value.toString(16).padStart(64, '0')}`;
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      signer: { kind: 'signed', rawTransaction: '0x02aa' },
      sleep: () => {
        mined = true;
        return Promise.resolve();
      },
      readers: [0, 1].map(() =>
        reader({
          estimateGas: () => Promise.resolve(100_000n),
          feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
          l1Fee: () => Promise.resolve(1n),
          call: (_to, data) => {
            const { functionName } = decodeDelayCall(data);
            if (functionName === 'queueNonce') return Promise.resolve(word(mined ? 6n : 5n));
            if (functionName === 'txNonce') return Promise.resolve(word(5n));
            return Promise.resolve(word(172_800n));
          },
        }),
      ),
      core: {
        queueCall: () => ({ to: config.delay, data: '0xabcd', value: 0n }),
        itemHash: () => `0x${'ab'.repeat(32)}`,
      },
    });
    await controller.refresh();
    expect(controller.state.get().queue).toMatchObject({ state: { queueNonce: 5n } });
    await controller.queue({ to: owner, value: 1n, data: '0x', operation: 0 });
    expect(controller.state.get().queue).toMatchObject({ state: { queueNonce: 6n } });
  });
});

describe('reading the vault', () => {
  it('keeps the newest read when an older one answers after it', async () => {
    let phase: 'old' | 'new' = 'old';
    let staleCalls = 0;
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const word = (value: bigint): `0x${string}` => `0x${value.toString(16).padStart(64, '0')}`;
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      readers: [0, 1].map(() =>
        reader({
          call: (_to, data) => {
            const { functionName } = decodeDelayCall(data);
            const stale = phase === 'old';
            if (stale) staleCalls += 1;
            const value =
              functionName === 'queueNonce'
                ? word(stale ? 5n : 6n)
                : functionName === 'txNonce'
                  ? word(5n)
                  : word(172_800n);
            return stale ? gate.then(() => value) : Promise.resolve(value);
          },
        }),
      ),
    });
    const older = controller.refresh();
    // Let the older read reach the chain before the newer one starts.
    while (staleCalls === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    phase = 'new';
    await controller.refresh();
    // Whatever the older read asks from now on still comes from before the withdrawal.
    phase = 'old';
    open();
    await older;
    expect(controller.state.get().queue).toMatchObject({ state: { queueNonce: 6n } });
  });
});

describe('restart-safe setup', () => {
  const hash = `0x${'ab'.repeat(32)}` as const;
  const pending = (overrides: Partial<PendingVault> = {}): PendingVault => ({
    config,
    guardianLabel: 'Sara',
    hash,
    startedAtMs: 1,
    ...overrides,
  });
  const withPending = (overrides: Partial<PendingVault> = {}) =>
    setPendingVault(emptyPersona, pending(overrides));
  const readers = (overrides: Partial<ChainReader> = {}) => [reader(overrides), reader(overrides)];

  it('remembers the vault as soon as it is signed, then the hash once it is sent', async () => {
    const { controller, persona, sent } = make();
    const states: PendingVault[][] = [];
    persona.subscribe(() => {
      states.push([...persona.get().pendingVaults]);
    });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(sent.signed).toBe(1);
    expect(states[0]).toEqual([{ config, guardianLabel: 'Sara', hash: null, startedAtMs: 5_000 }]);
    expect(states[1]?.[0]?.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(persona.get().pendingVaults).toEqual([]);
  });

  it('keeps nothing when the sheet was cancelled before signing', async () => {
    const { controller, persona } = make({ outcome: { kind: 'cancelled' } });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(persona.get().pendingVaults).toEqual([]);
  });

  it('keeps the vault when signing worked but no node took the transaction', async () => {
    const failing = readers({ broadcast: () => Promise.reject(new Error('down')) });
    const { controller, persona } = make({ readers: failing });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().notice).toEqual({ kind: 'failed' });
    expect(persona.get().pendingVaults).toHaveLength(1);
    expect(persona.get().pendingVaults[0]?.hash).toBeNull();
  });

  it('starts in the checking state when a creation was in flight at launch', () => {
    const { controller } = make({ persona: withPending() });
    expect(controller.state.get().stage).toEqual({ kind: 'confirming', hash });
  });

  it('shows the vault as protected only after the chain proves it, without sending anything', async () => {
    const { controller, persona, watched, sent } = make({
      persona: withPending(),
      readers: readers(),
    });
    expect(controller.state.get().record).toBeNull();
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
    expect(persona.get().vaults).toHaveLength(1);
    expect(persona.get().vaults[0]?.createdBlock).toBe(9n);
    expect(persona.get().vaults[0]?.guardianLabel).toBe('Sara');
    expect(persona.get().pendingVaults).toEqual([]);
    expect(watched).toHaveLength(1);
    expect(sent).toEqual({ signed: 0, broadcast: 0 });
  });

  it('says the setup did not finish when no receipt shows up, keeps the entry and sends nothing', async () => {
    const waiting = readers({ receipt: () => Promise.resolve(null) });
    const { controller, persona, sent } = make({ persona: withPending(), readers: waiting });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'unfinished' });
    expect(controller.state.get().record).toBeNull();
    expect(persona.get().vaults).toEqual([]);
    expect(persona.get().pendingVaults).toHaveLength(1);
    expect(sent).toEqual({ signed: 0, broadcast: 0 });
  });

  it('says it did not finish when the chain cannot be read', async () => {
    const { controller } = make({
      persona: withPending(),
      readers: [fakeReader('https://down.example'), fakeReader('https://down.example')],
    });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'unfinished' });
  });

  it('checks again on request and finishes once the chain has it', async () => {
    let mined = false;
    const flaky = readers({
      receipt: () =>
        Promise.resolve(mined ? { status: 'success', blockNumber: 9n, feePaid: 1n } : null),
    });
    const { controller } = make({ persona: withPending(), readers: flaky });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'unfinished' });
    mined = true;
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
  });

  it('reports a reverted creation, forgets it and sends nothing', async () => {
    const failed = readers({
      receipt: () => Promise.resolve({ status: 'reverted', blockNumber: 9n, feePaid: 1n }),
    });
    const { controller, persona, sent } = make({ persona: withPending(), readers: failed });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(controller.state.get().notice).toEqual({ kind: 'reverted' });
    expect(persona.get().pendingVaults).toEqual([]);
    expect(sent).toEqual({ signed: 0, broadcast: 0 });
  });

  // A front-runner who deploys the same Safe first makes the creation revert, and the salt the
  // guardian joined with would revert again for ever. The caller must drop that salt.
  it('tells the caller a reverted creation has spent its salt', async () => {
    const failed = readers({
      receipt: () => Promise.resolve({ status: 'reverted', blockNumber: 9n, feePaid: 1n }),
    });
    const { controller, spent } = make({ persona: withPending(), readers: failed });
    await controller.resume();
    expect(spent).toEqual(['failed']);
  });

  it('tells the caller a mismatched vault has spent its salt', async () => {
    const { controller, spent } = make({
      persona: withPending(),
      readers: readers(),
      core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) },
    });
    await controller.resume();
    expect(spent).toEqual(['failed']);
  });

  it('does not report a creation that is still being checked', async () => {
    const { controller, spent } = make({ persona: withPending(), readers: readers() });
    await controller.resume();
    expect(spent).not.toContain('failed');
  });

  it('tells the caller once the chain holds the vault as planned', async () => {
    const { controller, spent } = make();
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(spent).toEqual([`verified:${record.config.safe}`]);
  });

  it('refuses a vault whose chain state differs and does not store it', async () => {
    const { controller, persona } = make({
      persona: withPending(),
      readers: readers(),
      core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) },
    });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(persona.get().vaults).toEqual([]);
    expect(persona.get().pendingVaults).toHaveLength(1);
  });

  describe('when the app died before the hash was known', () => {
    const deployed = (block: bigint) =>
      readers({ codeAt: (_address, at) => Promise.resolve(at >= block ? '0x6001' : '0x') });

    it('finds the vault at its predicted address and shows it once verified', async () => {
      const { controller, persona, sent } = make({
        persona: withPending({ hash: null }),
        readers: deployed(40n),
      });
      expect(controller.state.get().stage).toEqual({ kind: 'confirming', hash: null });
      await controller.resume();
      expect(controller.state.get().stage).toEqual({ kind: 'ready' });
      expect(persona.get().vaults[0]?.createdBlock).toBe(40n);
      expect(persona.get().pendingVaults).toEqual([]);
      expect(sent).toEqual({ signed: 0, broadcast: 0 });
    });

    it('says it did not finish when nothing is deployed there', async () => {
      const { controller, sent } = make({
        persona: withPending({ hash: null }),
        readers: readers(),
        core: { verify: () => ({ kind: 'mismatch', field: 'notDeployed' }) },
      });
      await controller.resume();
      expect(controller.state.get().stage).toEqual({ kind: 'unfinished' });
      expect(sent).toEqual({ signed: 0, broadcast: 0 });
    });
  });

  it('does nothing without a pending creation', async () => {
    const { controller } = make();
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
  });

  it('does not look for a pending creation once a vault exists', async () => {
    const { controller } = make({
      persona: setPendingVault(saveVault(emptyPersona, record), pending()),
    });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
  });

  it('ignores a pending creation that belongs to another account', async () => {
    const { controller } = make({
      persona: withPending({ config: { ...config, owner: guardian } }),
    });
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    await controller.resume();
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
  });

  it('forgets the pending creation when the user starts again, and sends nothing', async () => {
    const waiting = readers({ receipt: () => Promise.resolve(null) });
    const { controller, persona, sent } = make({ persona: withPending(), readers: waiting });
    await controller.resume();
    controller.reset();
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(persona.get().pendingVaults).toEqual([]);
    expect(sent).toEqual({ signed: 0, broadcast: 0 });
  });
});

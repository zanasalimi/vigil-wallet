import { getAddress } from 'viem';

import type { SignerAccount } from '../signing/signer';
import { signerAccount, walletIdOf } from '../../test/fakes/wallets';
import type { PairFramesResult } from '../../modules/signer';
import {
  adapterDeps,
  adapterReader,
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
import { createPairingFlow } from './pairingFlow';
import type { PairingFlow, PairingState } from './service';

jest.mock('../vaults/setup', () => ({
  startSetup: jest.fn(),
  checkSetup: jest.fn(),
}));
jest.mock('./replacement', () => ({ createReplacement: jest.fn(), resumeReplacement: jest.fn() }));
import { createReplacement, resumeReplacement } from './replacement';
import { checkSetup, startSetup } from '../vaults/setup';

const setup = jest.mocked(startSetup);
const check = jest.mocked(checkSetup);
const mockedReplacement = jest.mocked(createReplacement);
const mockedResume = jest.mocked(resumeReplacement);

const part = (n: number, of: number) => `vgp1:${String(n)}/${String(of)}:AAAA`;
const frames = (...parts: string[]): PairFramesResult => ({ status: 'ok', parts });

async function until(flow: PairingFlow, step: PairingState['step']): Promise<PairingState> {
  for (let tries = 0; tries < 50; tries += 1) {
    const state = flow.state();
    if (state.step === step) return state;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`never reached ${step}, stuck at ${flow.state().step}`);
}

async function untilFrame(flow: PairingFlow, frame: string): Promise<void> {
  for (let tries = 0; tries < 50; tries += 1) {
    const state = flow.state();
    if ('frame' in state && state.frame === frame) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`never reached ${frame}`);
}

const hooks = () => ({ changed: jest.fn() });

function ownerVault(
  extra: Record<string, unknown> = {},
  held: readonly SignerAccount[] = [signerAccount(1, testAccount.address)],
) {
  const calls: string[] = [];
  // The pairing only enters the book once the digits were compared.
  let paired = false;
  const deps = adapterDeps({
    vault: {
      pairings: () =>
        Promise.resolve({ status: 'ok', book: paired ? bookOf([pairingOf()], []) : bookOf() }),
      reservedAccounts: () => Promise.resolve([0]),
      pairBeginMain: (...args) => {
        calls.push(`begin:${String(args[1])}:${args[0]}:${args[3]}:${JSON.stringify(args[2])}`);
        return Promise.resolve({ status: 'ok' });
      },
      pairFrames: () => Promise.resolve(frames(part(1, 1))),
      pairAccept: () => {
        calls.push('accept');
        return Promise.resolve({ status: 'ok' });
      },
      pairCompare: () => {
        paired = true;
        return Promise.resolve({ status: 'paired', pairingId: pairingA });
      },
      pairPlan: (_id, salt) => {
        calls.push(`plan:${salt}`);
        return Promise.resolve(frames(part(1, 2), part(2, 2)));
      },
      pairVerified: () => Promise.resolve({ status: 'ok' }),
      pairAbandon: () => {
        calls.push('abandon');
        return Promise.resolve({ status: 'ok' });
      },
      pairCancel: () => {
        calls.push('cancel');
        return Promise.resolve();
      },
      ...extra,
    },
    deps: {
      signer: fakeSigner({ kind: 'unavailable' }, held),
    },
  });
  return { deps, calls };
}

beforeEach(() => {
  setup.mockReset();
  check.mockReset();
});

describe('owner pairing', () => {
  it('walks the four frames, compares in the signer, then creates the vault', async () => {
    const { deps, calls } = ownerVault();
    const changed = hooks();
    setup.mockResolvedValue({
      kind: 'sent',
      hash: '0x01',
      config: {
        chainId: 84532,
        safe: safeA,
        delay: '0x00000000000000000000000000000000000000d1',
        canceller: '0x00000000000000000000000000000000000000e1',
        owner: ownerKey,
        guardian: guardianKey,
        cooldownSecs: 172_800,
        expirationSecs: 604_800,
      },
    });
    check.mockResolvedValue({
      kind: 'verified',
      check: { kind: 'protected', evidence: ['0xaa'] },
      createdBlock: 5n,
    });
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 48 },
      changed,
    );
    const invite = await until(flow, 'show');
    expect(invite).toMatchObject({
      step: 'show',
      frame: 'invite',
      parts: [part(1, 1)],
      expiresAt: 1_800_000_300,
    });
    // The signer lists no wallet for the reserved account, so the vault takes the next one.
    expect(calls[0]).toBe(
      `begin:1:Ana:Savings:${JSON.stringify({ chainId: '84532', cooldownSecs: 172800, expirationSecs: 604800 })}`,
    );

    flow.next();
    await until(flow, 'scan');
    expect(flow.feed(part(1, 1))).toBe('taken');
    const reveal = await until(flow, 'show');
    expect(reveal).toMatchObject({ frame: 'reveal' });

    flow.next();
    const plan = await until(flow, 'show');
    expect(plan).toMatchObject({ frame: 'plan', parts: [part(1, 2), part(2, 2)] });
    expect(calls).toContain(`plan:${deps.randomSalt()}`);

    flow.next();
    await until(flow, 'confirm');
    flow.confirm();
    await until(flow, 'done');
    expect(flow.state()).toEqual({ step: 'done', peerName: 'Sam phone' });
    expect(setup.mock.calls[0]?.[1]).toMatchObject({ cooldownHours: 48, salt: deps.randomSalt() });
    expect(changed.changed).toHaveBeenCalled();
    expect(deps.persona.get().vaults).toHaveLength(1);
  });

  it('stops when the person says the digits differ', async () => {
    const { deps } = ownerVault({ pairCompare: () => Promise.resolve({ status: 'discarded' }) });
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await until(flow, 'show');
    flow.next();
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'mismatch' });
  });

  it('stops with "owned-full" when every wallet account is taken', async () => {
    const { deps } = ownerVault({}, [signerAccount(1, testAccount.address, { ownsVault: true })]);
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'owned-full' });
  });

  it('makes the vault with the wallet the person chose', async () => {
    const { deps, calls } = ownerVault({}, [
      signerAccount(1, testAccount.address),
      signerAccount(2, '0x00000000000000000000000000000000000000a2'),
    ]);
    const flow = createPairingFlow(
      deps,
      {
        kind: 'owner',
        ownerName: 'Ana',
        vaultName: 'Savings',
        hours: 24,
        owner: walletIdOf(2),
      },
      hooks(),
    );
    await until(flow, 'show');
    expect(calls[0]).toMatch(/^begin:2:/);
  });

  it('stops when the chosen wallet already owns a vault', async () => {
    const { deps } = ownerVault({}, [
      signerAccount(1, testAccount.address),
      signerAccount(2, '0x00000000000000000000000000000000000000a2', { ownsVault: true }),
    ]);
    const flow = createPairingFlow(
      deps,
      {
        kind: 'owner',
        ownerName: 'Ana',
        vaultName: 'Savings',
        hours: 24,
        owner: walletIdOf(2),
      },
      hooks(),
    );
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'owned-full' });
  });

  it('maps a signer failure to its reason and ignores a stray code', async () => {
    const { deps } = ownerVault({
      pairAccept: () => Promise.resolve({ status: 'failed', reason: 'commit_mismatch' }),
    });
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    expect(flow.feed('https://example.com')).toBe('invalid');
    flow.feed(part(1, 1));
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'mismatch' });
  });

  it('does not call a code unreadable while the last one is still being checked', async () => {
    const { deps } = ownerVault();
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    // The camera keeps reading the same code until the step moves on.
    expect(flow.feed(part(1, 1))).toBe('taken');
  });

  it('waits for every part before accepting a frame', async () => {
    const { deps, calls } = ownerVault();
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(2, 2));
    expect(flow.state()).toMatchObject({ step: 'scan', have: 1, frames: 2 });
    expect(calls).not.toContain('accept');
    flow.feed(part(1, 2));
    await until(flow, 'show');
    expect(calls).toContain('accept');
  });

  it('abandons the plan when the chain shows a different vault', async () => {
    const { deps, calls } = ownerVault();
    setup.mockResolvedValue({
      kind: 'sent',
      hash: '0x01',
      config: {
        chainId: 84532,
        safe: safeA,
        delay: '0x00000000000000000000000000000000000000d1',
        canceller: '0x00000000000000000000000000000000000000e1',
        owner: ownerKey,
        guardian: guardianKey,
        cooldownSecs: 172_800,
        expirationSecs: 604_800,
      },
    });
    check.mockResolvedValue({
      kind: 'verified',
      check: { kind: 'mismatch', field: 'owners' },
      createdBlock: 5n,
    });
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await until(flow, 'show');
    flow.next();
    await until(flow, 'show');
    flow.next();
    await until(flow, 'confirm');
    flow.confirm();
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'mismatch' });
    expect(calls).toContain('abandon');
  });

  it('stops short of the fee with a reason of its own', async () => {
    const { deps } = ownerVault();
    setup.mockResolvedValue({ kind: 'short-of-funds', shortfall: 1n });
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await until(flow, 'show');
    flow.next();
    await until(flow, 'show');
    flow.next();
    await until(flow, 'confirm');
    flow.confirm();
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'short-of-fee' });
  });

  it('leaving throws the pairing away in the signer', async () => {
    const { deps, calls } = ownerVault();
    const flow = createPairingFlow(
      deps,
      { kind: 'owner', ownerName: 'Ana', vaultName: 'Savings', hours: 24 },
      hooks(),
    );
    await until(flow, 'show');
    flow.cancel();
    expect(calls).toContain('cancel');
  });
});

describe('guardian pairing', () => {
  function guardianVault(extra: Record<string, unknown> = {}) {
    const calls: string[] = [];
    const deps = adapterDeps({
      book: bookOf(
        [
          pairingOf({
            role: 'guardian',
            key: { kind: 'guardian', address: guardianKey, index: 0 },
          }),
        ],
        [vaultOf({ role: 'guardian' })],
      ),
      readers: [
        adapterReader('a', { balance: () => Promise.resolve(0n) }),
        adapterReader('b', { balance: () => Promise.resolve(0n) }),
      ],
      vault: {
        guardianKeyAddresses: () => Promise.resolve([guardianKey, ownerKey]),
        pairBeginGuardian: (label, used) => {
          calls.push(`begin:${label}:${used.join(',')}`);
          return Promise.resolve({ status: 'ok' });
        },
        pairFrames: () => Promise.resolve(frames(part(1, 1))),
        pairAccept: () => Promise.resolve({ status: 'ok' }),
        pairCompare: () => Promise.resolve({ status: 'paired', pairingId: pairingA }),
        pairJoin: (id, parts) => {
          calls.push(`join:${id}:${String(parts.length)}`);
          return Promise.resolve({
            status: 'joined',
            vault: vaultOf().vault,
          });
        },
        ...extra,
      },
    });
    return { deps, calls };
  }

  it('reads the invite, shows its reply, reads the reveal, compares and joins', async () => {
    const { deps, calls } = guardianVault();
    const changed = hooks();
    const flow = createPairingFlow(deps, { kind: 'guardian' }, changed);
    await until(flow, 'scan');
    // Key 0 belongs to the pairing already in the book, so key 1 is the first one read.
    expect(calls).toEqual(['begin:Test phone:true,false']);
    flow.feed(part(1, 1));
    expect(await until(flow, 'show')).toMatchObject({ frame: 'reply' });
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await untilFrame(flow, 'plan');
    flow.feed(part(1, 2));
    flow.feed(part(2, 2));
    await until(flow, 'done');
    expect(calls).toContain(`join:${pairingA}:2`);
    expect(flow.state()).toEqual({ step: 'done', peerName: 'Sam phone' });
    expect(changed.changed).toHaveBeenCalled();
  });

  it('never starts when the keys on chain cannot be read', async () => {
    const { deps, calls } = guardianVault();
    const offline = { ...deps, access: { ...deps.access, signingPair: () => null } };
    const flow = createPairingFlow(offline, { kind: 'guardian' }, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'offline' });
    expect(calls).toEqual([]);
  });

  it('stops quietly when the guardian words window was left', async () => {
    const { deps } = guardianVault({
      pairBeginGuardian: () => Promise.resolve({ status: 'cancelled' }),
    });
    const flow = createPairingFlow(deps, { kind: 'guardian' }, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'words-cancelled' });
  });

  it('reports a full phone', async () => {
    const { deps } = guardianVault({
      pairBeginGuardian: () => Promise.resolve({ status: 'failed', reason: 'guarding_full' }),
    });
    const flow = createPairingFlow(deps, { kind: 'guardian' }, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'guarding-full' });
  });

  it('reads the keys again once when the free key was taken in the meantime', async () => {
    const answers = [
      { status: 'failed', reason: 'keys_exhausted' } as const,
      { status: 'ok' } as const,
    ];
    const tries: string[] = [];
    const { deps } = guardianVault({
      pairBeginGuardian: (_label: string, used: readonly boolean[]) => {
        tries.push(used.join(','));
        return Promise.resolve(answers.shift() ?? { status: 'failed', reason: 'keys_exhausted' });
      },
    });
    const flow = createPairingFlow(deps, { kind: 'guardian' }, hooks());
    await until(flow, 'scan');
    expect(tries).toEqual(['true,false', 'true,false']);
  });

  it('reports a full phone when the keys are still exhausted after reading them again', async () => {
    let tries = 0;
    const { deps } = guardianVault({
      pairBeginGuardian: () => {
        tries += 1;
        return Promise.resolve({ status: 'failed', reason: 'keys_exhausted' });
      },
    });
    const flow = createPairingFlow(deps, { kind: 'guardian' }, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'guarding-full' });
    expect(tries).toBe(2);
  });

  it('tells the scan step when the session ends', async () => {
    const { deps } = guardianVault();
    const flow = createPairingFlow(
      { ...deps, nowMs: () => 1_800_000_000_000 },
      { kind: 'guardian' },
      hooks(),
    );
    expect(await until(flow, 'scan')).toMatchObject({ expiresAt: 1_800_000_300 });
  });

  it('refuses a part once the invite has expired', async () => {
    const clock = { now: 1_800_000_000_000 };
    const { deps } = guardianVault();
    const flow = createPairingFlow(
      { ...deps, nowMs: () => clock.now },
      { kind: 'guardian' },
      hooks(),
    );
    await until(flow, 'scan');
    clock.now += 301_000;
    expect(flow.feed(part(1, 1))).toBe('expired');
    expect(flow.state()).toEqual({ step: 'stopped', reason: 'expired' });
  });
});

describe('replace pairing', () => {
  const answerParts = [part(1, 1)];

  function replaceVault(extra: Record<string, unknown> = {}) {
    const calls: string[] = [];
    const base = ownerVault({
      pairings: () => Promise.resolve({ status: 'ok', book: bookOf([pairingOf()], [vaultOf()]) }),
      pairBeginReplacement: (...args: string[]) => {
        calls.push(`replace:${args.join(':')}`);
        return Promise.resolve({ status: 'ok' });
      },
      pairCompare: () => Promise.resolve({ status: 'paired', pairingId: 'bb'.repeat(32) }),
      ...extra,
    });
    return { ...base, calls };
  }

  const prepare = jest.fn();
  const finish = jest.fn();
  beforeEach(() => {
    prepare.mockReset();
    finish.mockReset();
    mockedReplacement.mockReset();
    mockedResume.mockReset();
    mockedResume.mockResolvedValue({ kind: 'none' });
    mockedReplacement.mockReturnValue({ prepare, finish });
    prepare.mockResolvedValue({
      ok: true,
      value: { parts: [part(1, 1)], expiresAt: 1_800_000_240 },
    });
    finish.mockResolvedValue({
      kind: 'done',
      guardianLabel: 'New phone',
      vaultId: 'cc'.repeat(32),
    });
  });

  async function reachRelease(flow: PairingFlow) {
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await until(flow, 'show');
    flow.next();
    await untilFrame(flow, 'release');
  }

  const input = { kind: 'replace', vaultId: pairingA, ownerName: 'Ana' } as const;

  it('pairs the new guardian for the same vault, then shows the request for the old one', async () => {
    const { deps, calls } = replaceVault();
    const flow = createPairingFlow(deps, input, hooks());
    await reachRelease(flow);
    expect(calls[0]).toBe(`replace:84532:${getAddress(safeA)}:Ana`);
    expect(flow.state()).toEqual({
      step: 'show',
      frame: 'release',
      parts: [part(1, 1)],
      expiresAt: 1_800_000_240,
    });
    expect(mockedReplacement).toHaveBeenCalledWith(
      deps,
      { vaultId: pairingA, successorId: 'bb'.repeat(32) },
      expect.anything(),
    );
  });

  it('never shows the plan frame or asks for the vault to be created', async () => {
    const { deps } = replaceVault();
    const flow = createPairingFlow(deps, input, hooks());
    await reachRelease(flow);
    flow.next();
    expect(await until(flow, 'scan')).toMatchObject({ frame: 'answer' });
    expect(setup).not.toHaveBeenCalled();
  });

  it('takes the old guardian answer even after the invite has run out, then finishes', async () => {
    const { deps } = replaceVault();
    const flow = createPairingFlow(deps, input, hooks());
    await reachRelease(flow);
    flow.next();
    await until(flow, 'scan');
    deps.nowMs = () => 1_800_000_000_000 + 700_000;
    expect(flow.feed(answerParts[0] ?? '')).toBe('taken');
    expect(await until(flow, 'done')).toEqual({
      step: 'done',
      peerName: 'New phone',
      vaultId: 'cc'.repeat(32),
    });
    expect(finish).toHaveBeenCalledWith([part(1, 1)]);
  });

  it('shows that the answer is being checked and sent while it works', async () => {
    const { deps } = replaceVault();
    let release: (value: unknown) => void = () => undefined;
    finish.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const flow = createPairingFlow(deps, input, hooks());
    await reachRelease(flow);
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    expect(await until(flow, 'replacing')).toEqual({ step: 'replacing' });
    release({ kind: 'done', guardianLabel: 'New phone', vaultId: pairingA });
    await until(flow, 'done');
  });

  it('goes back to scanning with the reason when the scan was not the answer', async () => {
    const { deps } = replaceVault();
    finish.mockResolvedValueOnce({ kind: 'again', reason: 'invalid' });
    const flow = createPairingFlow(deps, input, hooks());
    await reachRelease(flow);
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await until(flow, 'scan')).toEqual({
      step: 'scan',
      frame: 'answer',
      have: 0,
      frames: 0,
      problem: 'invalid',
    });
    flow.feed(part(1, 1));
    await until(flow, 'done');
  });

  it.each(['expired', 'stale', 'reverted', 'mismatch', 'offline', 'timeout'] as const)(
    'stops with %s when finishing fails that way',
    async (reason) => {
      const { deps } = replaceVault();
      finish.mockResolvedValue({ kind: 'failed', reason });
      const flow = createPairingFlow(deps, input, hooks());
      await reachRelease(flow);
      flow.next();
      await until(flow, 'scan');
      flow.feed(part(1, 1));
      expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason });
    },
  );

  it('finishes a replacement the chain already shows, without pairing or asking again', async () => {
    const { deps, calls } = replaceVault();
    mockedResume.mockResolvedValue({
      kind: 'done',
      guardianLabel: 'New phone',
      vaultId: 'dd'.repeat(32),
    });
    const changed = hooks();
    const flow = createPairingFlow(deps, input, changed);
    expect(await until(flow, 'done')).toEqual({
      step: 'done',
      peerName: 'New phone',
      vaultId: 'dd'.repeat(32),
    });
    expect(calls).toEqual([]);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('stops with the reason when the chain cannot confirm the replacement that ran', async () => {
    const { deps, calls } = replaceVault();
    mockedResume.mockResolvedValue({ kind: 'failed', reason: 'offline' });
    const flow = createPairingFlow(deps, input, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'offline' });
    expect(calls).toEqual([]);
  });

  it('stops when the request cannot be made', async () => {
    const { deps } = replaceVault();
    prepare.mockResolvedValue({ ok: false, reason: 'rejected' });
    const flow = createPairingFlow(deps, input, hooks());
    await until(flow, 'show');
    flow.next();
    await until(flow, 'scan');
    flow.feed(part(1, 1));
    await until(flow, 'show');
    flow.next();
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'rejected' });
  });

  it('stops before pairing when this phone does not own that vault', async () => {
    const { deps, calls } = replaceVault({
      pairings: () => Promise.resolve({ status: 'ok', book: bookOf() }),
    });
    const flow = createPairingFlow(deps, input, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'not-paired' });
    expect(calls).toEqual([]);
  });

  it('stops with the signer reason when the new pairing cannot begin', async () => {
    const { deps } = replaceVault({
      pairBeginReplacement: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    });
    const flow = createPairingFlow(deps, input, hooks());
    expect(await until(flow, 'stopped')).toEqual({ step: 'stopped', reason: 'unavailable' });
  });
});

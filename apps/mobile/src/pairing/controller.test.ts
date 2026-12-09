import type {
  PairCompareResult,
  PairedPeer,
  PairFramesResult,
  PairJoinResult,
  PairStepResult,
} from '../../modules/signer';
import { createPairingController, type PairingPort } from './controller';

const peer: PairedPeer = {
  role: 'main',
  own: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
  peer: '0x27b1fdb04752bbc536007a920d24acb045561c26',
  peerLabel: 'Pixel 8',
  chainId: '84532',
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
  createdAt: '1765000000',
};
const vault = {
  chainId: '84532',
  safe: '0x52908400098527886E0F7030069857D2E4169EE7',
  delay: '0x8617E340B3D01FA5F11F306F4090FD50E238070D',
  canceller: '0xde709f2102306220921060314715629080e2fb77',
  guardian: '0x27b1fdb04752bbc536007a920d24acb045561c26',
  owner: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
};
const ok: PairStepResult = { status: 'ok' };

interface Script {
  begin?: PairStepResult;
  frames?: PairFramesResult[];
  accept?: PairStepResult[];
  compare?: PairCompareResult;
  plan?: PairFramesResult;
  join?: PairJoinResult;
}

function harness(role: 'main' | 'guardian', script: Script = {}, replacement = false) {
  const calls: string[] = [];
  const frames = [...(script.frames ?? [])];
  const accepts = [...(script.accept ?? [])];
  const port: PairingPort = {
    begin: (r, label) => {
      calls.push(`begin:${r}:${label}`);
      return Promise.resolve(script.begin ?? ok);
    },
    beginReplacement: (label) => {
      calls.push(`beginReplacement:${label}`);
      return Promise.resolve(script.begin ?? ok);
    },
    frames: () => {
      calls.push('frames');
      return Promise.resolve(frames.shift() ?? { status: 'ok', parts: ['vgp1:1/1:AAAA'] });
    },
    accept: (parts) => {
      calls.push(`accept:${parts.join('|')}`);
      return Promise.resolve(accepts.shift() ?? ok);
    },
    compare: () => {
      calls.push('compare');
      return Promise.resolve(script.compare ?? { status: 'paired', peer });
    },
    plan: (salt) => {
      calls.push(`plan:${salt}`);
      return Promise.resolve(script.plan ?? { status: 'ok', parts: [`plan:${salt}`] });
    },
    join: (parts) => {
      calls.push(`join:${parts.join('|')}`);
      return Promise.resolve(script.join ?? { status: 'joined', vault });
    },
    cancel: () => {
      calls.push('cancel');
      return Promise.resolve();
    },
  };
  const controller = createPairingController({
    role,
    port,
    label: role === 'main' ? 'iPhone 15' : 'Pixel 8',
    account: 0,
    settings: { chainId: '84532', cooldownSecs: 172_800, expirationSecs: 604_800 },
    randomSalt: () => `0x${'ab'.repeat(32)}`,
    replacement,
  });
  return { controller, calls, state: () => controller.state.get() };
}

describe('pairing, owner side', () => {
  it('shows the commit, scans the reply, shows the reveal, compares in the signer, then shows the vault plan', async () => {
    const { controller, calls, state } = harness('main', {
      frames: [
        { status: 'ok', parts: ['vgp1:1/1:COMMIT'] },
        { status: 'ok', parts: ['vgp1:1/2:R1', 'vgp1:2/2:R2'] },
      ],
    });
    await controller.start();
    expect(state()).toEqual({ kind: 'show', step: 'commit', parts: ['vgp1:1/1:COMMIT'] });
    await controller.next();
    expect(state()).toEqual({ kind: 'scan', step: 'reply', have: 0, total: 0 });

    await controller.feed('vgp1:1/1:GUARDIAN');
    expect(calls).toContain('accept:vgp1:1/1:GUARDIAN');
    expect(state()).toEqual({
      kind: 'show',
      step: 'reveal',
      parts: ['vgp1:1/2:R1', 'vgp1:2/2:R2'],
    });

    await controller.next();
    expect(calls).toContain('compare');
    const plan = state();
    expect(plan).toEqual({
      kind: 'plan',
      parts: [`plan:0x${'ab'.repeat(32)}`],
      peer,
      salt: `0x${'ab'.repeat(32)}`,
    });
    controller.finish();
    expect(state()).toEqual({
      kind: 'done',
      result: {
        role: 'main',
        guardian: peer.peer,
        guardianLabel: 'Pixel 8',
        salt: `0x${'ab'.repeat(32)}`,
        cooldownSecs: 172_800,
      },
    });
  });

  it('reports progress on a partial scan and keeps the camera going', async () => {
    const { controller, state } = harness('main');
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/2:AAAA');
    expect(state()).toEqual({ kind: 'scan', step: 'reply', have: 1, total: 2 });
  });

  it('shows the mismatch screen when the user says the codes differ, and keeps nothing', async () => {
    const { controller, calls, state } = harness('main', { compare: { status: 'discarded' } });
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:G');
    await controller.next();
    expect(state()).toEqual({ kind: 'mismatch' });
    expect(calls).toContain('compare');
  });

  it('asks the signer for the plan with only the salt, and keeps nothing else to say', async () => {
    const { controller, calls, state } = harness('main');
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:G');
    await controller.next();
    expect(calls).toContain(`plan:0x${'ab'.repeat(32)}`);
    expect(state()).toMatchObject({ kind: 'plan', parts: [`plan:0x${'ab'.repeat(32)}`] });
  });

  it('fails when the signer will not sign the plan', async () => {
    const { controller, state } = harness('main', {
      plan: { status: 'failed', reason: 'bad_params' },
    });
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:G');
    await controller.next();
    expect(state()).toEqual({ kind: 'failed', reason: 'bad_params' });
  });

  it('never asks the signer for the digits or says for the user that they match', async () => {
    const { controller } = harness('main');
    expect(Object.keys(controller)).not.toContain('confirm');
    await controller.start();
    expect(Object.keys(controller.state.get())).not.toContain('code');
  });

  it('fails with the signer reason when the comparison cannot run', async () => {
    const { controller, state } = harness('main', {
      compare: { status: 'failed', reason: 'locked' },
    });
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:G');
    await controller.next();
    expect(state()).toEqual({ kind: 'failed', reason: 'locked' });
  });

  it.each([
    ['expired', 'expired'],
    ['commit_mismatch', 'commit_mismatch'],
    ['bad_signature', 'bad_signature'],
    ['wrong_order', 'wrong_order'],
    ['bad_part', 'bad_part'],
  ] as const)(
    'fails with %s when the other phone sends something the core refuses',
    async (reason, shown) => {
      const { controller, state } = harness('main', { accept: [{ status: 'failed', reason }] });
      await controller.start();
      await controller.next();
      await controller.feed('vgp1:1/1:G');
      expect(state()).toEqual({ kind: 'failed', reason: shown });
    },
  );

  it('fails when the pairing cannot start and tells the reason', async () => {
    const { controller, state } = harness('main', {
      begin: { status: 'failed', reason: 'locked' },
    });
    await controller.start();
    expect(state()).toEqual({ kind: 'failed', reason: 'locked' });
  });

  it('starts over from the beginning after a failure', async () => {
    const { controller, calls, state } = harness('main', {
      accept: [{ status: 'failed', reason: 'expired' }],
    });
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:G');
    await controller.start();
    expect(state().kind).toBe('show');
    expect(calls.filter((call) => call.startsWith('begin'))).toHaveLength(2);
  });

  it('cancels the native session when the user backs out', async () => {
    const { controller, calls, state } = harness('main');
    await controller.start();
    await controller.cancel();
    expect(state()).toEqual({ kind: 'cancelled' });
    expect(calls).toContain('cancel');
  });

  it('ignores text that is not a frame part', async () => {
    const { controller, calls, state } = harness('main');
    await controller.start();
    await controller.next();
    await controller.feed('hello');
    expect(state()).toEqual({ kind: 'scan', step: 'reply', have: 0, total: 0 });
    expect(calls.some((call) => call.startsWith('accept'))).toBe(false);
  });
});

describe('pairing, guardian side', () => {
  it('scans the commit, shows its reply, scans the reveal, compares, then joins the vault', async () => {
    const { controller, calls, state } = harness('guardian', {
      frames: [{ status: 'ok', parts: ['vgp1:1/1:GUARDIAN'] }],
    });
    await controller.start();
    expect(state()).toEqual({ kind: 'scan', step: 'commit', have: 0, total: 0 });
    await controller.feed('vgp1:1/1:COMMIT');
    expect(state()).toEqual({ kind: 'show', step: 'reply', parts: ['vgp1:1/1:GUARDIAN'] });
    await controller.next();
    expect(state()).toEqual({ kind: 'scan', step: 'reveal', have: 0, total: 0 });
    await controller.feed('vgp1:1/1:REVEAL');
    expect(calls).toContain('compare');
    expect(state()).toEqual({ kind: 'scan', step: 'plan', have: 0, total: 0 });
    await controller.feed('vgp1:1/1:PLAN');
    expect(calls).toContain('join:vgp1:1/1:PLAN');
    expect(state()).toEqual({
      kind: 'done',
      result: { role: 'guardian', vault },
    });
  });

  it('refuses a vault the paired keys do not describe', async () => {
    const { controller, state } = harness('guardian', {
      join: { status: 'failed', reason: 'plan_mismatch' },
    });
    await controller.start();
    await controller.feed('vgp1:1/1:COMMIT');
    await controller.next();
    await controller.feed('vgp1:1/1:REVEAL');
    await controller.feed('vgp1:1/1:PLAN');
    expect(state()).toEqual({ kind: 'failed', reason: 'plan_mismatch' });
  });

  it('takes the plan later if the guardian leaves the screen after pairing', () => {
    const { controller, state } = harness('guardian');
    controller.resumeAtPlan();
    expect(state()).toEqual({ kind: 'scan', step: 'plan', have: 0, total: 0 });
  });
});

describe('pairing the guardian that takes over', () => {
  const frames = [
    { status: 'ok', parts: ['vgp1:1/1:COMMIT'] },
    { status: 'ok', parts: ['vgp1:1/1:REVEAL'] },
  ] as const satisfies PairFramesResult[];

  it('starts the replacement pairing in the signer, with no settings to choose', async () => {
    const { controller, calls, state } = harness('main', { frames: [...frames] }, true);
    await controller.start();
    expect(calls).toContain('beginReplacement:iPhone 15');
    expect(calls.some((call) => call.startsWith('begin:'))).toBe(false);
    expect(state()).toEqual({ kind: 'show', step: 'commit', parts: ['vgp1:1/1:COMMIT'] });
  });

  it('ends at the comparison: there is no vault plan to show, the vault already exists', async () => {
    const { controller, calls, state } = harness('main', { frames: [...frames] }, true);
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:GUARDIAN');
    await controller.next();
    expect(calls.some((call) => call.startsWith('plan:'))).toBe(false);
    expect(state()).toEqual({
      kind: 'done',
      result: { role: 'replacement', guardian: peer.peer, guardianLabel: peer.peerLabel },
    });
  });

  it('keeps the mismatch screen when the codes differ, and stores nothing', async () => {
    const { controller, state } = harness(
      'main',
      { frames: [...frames], compare: { status: 'discarded' } },
      true,
    );
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:GUARDIAN');
    await controller.next();
    expect(state()).toEqual({ kind: 'mismatch' });
  });

  it('says why when the signer will not pair a replacement, for example the same phone again', async () => {
    const { controller, state } = harness(
      'main',
      { frames: [...frames], compare: { status: 'failed', reason: 'same_key' } },
      true,
    );
    await controller.start();
    await controller.next();
    await controller.feed('vgp1:1/1:GUARDIAN');
    await controller.next();
    expect(state()).toEqual({ kind: 'failed', reason: 'same_key' });
  });

  it('fails when the signer has no vault to replace a guardian in', async () => {
    const { controller, state } = harness(
      'main',
      { begin: { status: 'failed', reason: 'not_available' } },
      true,
    );
    await controller.start();
    expect(state()).toEqual({ kind: 'failed', reason: 'not_available' });
  });
});

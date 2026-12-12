import { encodeAbiParameters, type Address, type Hex } from 'viem';

import type { PairedState, PairFailureReason, ReleaseReadResult } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { MessageOutcome } from '../signing/native';
import type { VaultCore } from '../vaults/core';
import { createGuardianRelease, type GuardianReleaseDeps } from './release';

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const recipient: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const paired: PairedState = {
  peer: {
    role: 'guardian',
    own,
    peer: main,
    peerLabel: 'iPhone 15',
    chainId: '84532',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
    createdAt: '1765000000',
  },
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: own, owner: main }],
};

const safeTx = {
  safe,
  to: recipient,
  value: '1000000000000000',
  data: '',
  operation: 'call',
  nonce: '7',
} as const;
const hash = `0x${'ab'.repeat(32)}`;
const read: ReleaseReadResult = { status: 'read', chainId: '84532', safeTx, hash: 'ab'.repeat(32) };
const guardianSignature: Hex = `0x${'22'.repeat(65)}`;

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);
const reader = (nonce: () => Promise<Hex>): ChainReader =>
  fakeReader('https://a.example', { call: () => nonce() });

function make(
  options: {
    paired?: PairedState;
    read?: () => Promise<ReleaseReadResult>;
    nonce?: () => Promise<Hex>;
    laterNonce?: () => Promise<Hex>;
    readers?: ChainReader[];
    core?: Partial<VaultCore>;
    sheet?: MessageOutcome;
    answer?: () => ReturnType<GuardianReleaseDeps['pairing']['pairReleaseAnswer']>;
    account?: Address;
    chainId?: number;
  } = {},
) {
  let calls = 0;
  const nonce = options.nonce ?? (() => Promise.resolve(word(7n)));
  const nonceNow = (): Promise<Hex> => {
    calls += 1;
    return calls <= 2 || options.laterNonce === undefined ? nonce() : options.laterNonce();
  };
  const signed: unknown[] = [];
  const answered: unknown[] = [];
  const deps: GuardianReleaseDeps = {
    chain: found,
    account: {
      signer: { kind: 'derived', index: 0 },
      address: options.account ?? own,
      name: 'Guardian',
    },
    access: accessWith(options.readers ?? [reader(nonceNow), reader(nonceNow)]),
    vaultCore: {
      ...unavailableVaultCore,
      verify: () => ({ kind: 'protected' }),
      ...options.core,
    },
    vaultSigner: {
      signSafeTx: (request) => {
        signed.push(request);
        return Promise.resolve(options.sheet ?? { kind: 'signed', signature: guardianSignature });
      },
      signReplaceGuardian: () => Promise.resolve({ kind: 'unavailable' }),
    },
    paired: () => options.paired ?? paired,
    pairing: {
      pairReleaseRead: options.read ?? (() => Promise.resolve(read)),
      pairReleaseAnswer: (chainId, tx, signature) => {
        answered.push({ chainId, tx, signature });
        return options.answer === undefined
          ? Promise.resolve({ status: 'ok', parts: ['vgp1:1/1:answer'] })
          : options.answer();
      },
    },
  };
  return {
    controller: createGuardianRelease({ ...deps, wait: () => Promise.resolve() }),
    signed,
    answered,
  };
}

const failed = (
  reason: PairFailureReason,
): Promise<{ status: 'failed'; reason: PairFailureReason }> =>
  Promise.resolve({ status: 'failed', reason });

describe('a request arriving on the guardian', () => {
  it('shows a request that is fresh, from the paired phone, for its vault and in step with the chain', async () => {
    const t = make();
    await t.controller.receive(['vgp1:1/1:request']);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'review',
      peerLabel: 'iPhone 15',
      hash,
    });
    expect(t.signed).toEqual([]);
  });

  it.each([
    ['expired', 'expired'],
    ['bad_signature', 'tampered'],
    ['commit_mismatch', 'tampered'],
    ['bad_params', 'wrong-vault'],
    ['plan_mismatch', 'wrong-vault'],
    ['not_available', 'unavailable'],
    ['locked', 'locked'],
    ['bad_frame', 'unreadable'],
    ['incomplete', 'unreadable'],
    ['internal', 'failed'],
  ] as const)('refuses a request the signer refuses as %s with %s', async (reason, expected) => {
    const t = make({ read: () => failed(reason) });
    await t.controller.receive(['vgp1:1/1:request']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: expected });
    expect(t.signed).toEqual([]);
  });

  it('has nothing to approve when it is not paired for a vault, as in the decoy', async () => {
    const t = make({ paired: { peer: null, vaults: [] } });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
  });

  it('refuses a request for another network than the one it watches', async () => {
    const t = make({ read: () => Promise.resolve({ ...read, chainId: '1' } as ReleaseReadResult) });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'wrong-network' });
  });

  it('refuses a request for a vault other than the one it guards', async () => {
    const other = { ...read, safeTx: { ...safeTx, safe: delay } } as ReleaseReadResult;
    const t = make({ read: () => Promise.resolve(other) });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'wrong-vault' });
  });

  it('refuses when the guardian recorded for the vault is another account', async () => {
    const t = make({ account: main });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'wrong-vault' });
  });

  it('needs the network to check the vault and says so when offline', async () => {
    const t = make({ readers: [] });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    const unreadable = make({ core: { verify: () => ({ kind: 'error' }) } });
    await unreadable.controller.receive(['x']);
    expect(unreadable.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('refuses a vault the chain does not show as agreed', async () => {
    const t = make({ core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) } });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
  });

  it('refuses a request signed for a nonce the vault has moved past or not reached', async () => {
    for (const onChain of [6n, 8n]) {
      const t = make({ nonce: () => Promise.resolve(word(onChain)) });
      await t.controller.receive(['x']);
      expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
    }
  });

  it('is offline, not stale, when the nonce cannot be read', async () => {
    const t = make({ nonce: () => Promise.reject(new Error('down')) });
    await t.controller.receive(['x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
  });
});

describe('approving on the guardian', () => {
  async function reviewing(options: Parameters<typeof make>[0] = {}) {
    const t = make(options);
    await t.controller.receive(['x']);
    return t;
  }

  it('signs the exact fields the core read, and answers with the signature', async () => {
    const t = await reviewing();
    await t.controller.approve();
    expect(t.signed).toEqual([
      {
        signer: { kind: 'derived', index: 0 },
        tx: {
          chainId: 84532,
          safe,
          to: recipient,
          value: 10n ** 15n,
          data: '0x',
          operation: 'call',
          nonce: 7n,
        },
      },
    ]);
    expect(t.answered).toEqual([{ chainId: '84532', tx: safeTx, signature: guardianSignature }]);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'answered',
      parts: ['vgp1:1/1:answer'],
    });
  });

  it('checks the nonce again at the moment of approval', async () => {
    const t = await reviewing({ laterNonce: () => Promise.resolve(word(8n)) });
    await t.controller.approve();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.signed).toEqual([]);
  });

  it('does not sign while it cannot read the chain again', async () => {
    const t = await reviewing({ laterNonce: () => Promise.reject(new Error('down')) });
    await t.controller.approve();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(t.signed).toEqual([]);
  });

  it('sends nothing when the user declines, in the app or on the sheet', async () => {
    const declined = await reviewing();
    declined.controller.decline();
    expect(declined.controller.state.get().stage).toEqual({ kind: 'declined' });
    await declined.controller.approve();
    expect(declined.signed).toEqual([]);

    const closed = await reviewing({ sheet: { kind: 'cancelled' } });
    await closed.controller.approve();
    expect(closed.controller.state.get().stage).toEqual({ kind: 'declined' });
    expect(closed.answered).toEqual([]);
  });

  it.each([
    [{ kind: 'locked' }, 'locked'],
    [{ kind: 'unavailable' }, 'unavailable'],
  ] as const)('ends when the sheet says %j', async (sheet, reason) => {
    const t = await reviewing({ sheet });
    await t.controller.approve();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason });
  });

  it('keeps the core reasons when the sheet blocks the request', async () => {
    const t = await reviewing({ sheet: { kind: 'blocked', reasons: ['safe_not_paired'] } });
    await t.controller.approve();
    expect(t.controller.state.get().stage).toEqual({
      kind: 'failed',
      reason: 'blocked',
      reasons: ['safe_not_paired'],
    });
  });

  it('does not show a signature the signer refused to frame', async () => {
    const t = await reviewing({ answer: () => failed('bad_signature') });
    await t.controller.approve();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'tampered' });
  });

  it('does nothing when there is no request to approve', async () => {
    const t = make();
    await t.controller.approve();
    expect(t.signed).toEqual([]);
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
  });

  it('answers a request once', async () => {
    const t = await reviewing();
    await t.controller.approve();
    await t.controller.approve();
    expect(t.signed).toHaveLength(1);
  });

  it('can be cleared to take the next request', async () => {
    const t = await reviewing();
    t.controller.reset();
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
  });
});

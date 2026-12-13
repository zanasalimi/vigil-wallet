import { encodeAbiParameters, parseTransaction, type Address, type Hex } from 'viem';

import type { PairFailureReason, ReleaseAcceptResult } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { MessageOutcome } from '../signing/native';
import type { SigningOutcome } from '../signing/signer';
import type { ChainReader } from '../rpc/reader';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import type { VaultCore } from './core';
import { createReleaseController, releaseWindowMs, type ReleaseDeps } from './release';
import type { VaultRecord } from './types';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const recipient: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const ownerSignature: Hex = `0x${'11'.repeat(65)}`;
const guardianSignature = '22'.repeat(65);

const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay,
    canceller,
    owner,
    guardian,
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Pixel 8',
  createdBlock: 95n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

function reader(nonce: () => Promise<Hex>): ChainReader {
  return fakeReader('https://a.example', {
    call: (to) => (to === safe ? nonce() : Promise.reject(new Error('unexpected read'))),
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    balance: () => Promise.resolve(10n ** 18n),
    transactionCount: () => Promise.resolve(0),
    estimateGas: () => Promise.resolve(60_000n),
    l1Fee: () => Promise.resolve(1n),
    feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
    broadcast: () => Promise.resolve('0x01'),
    receipt: () => Promise.resolve({ status: 'success', blockNumber: 101n, feePaid: 1n }),
  });
}

type Pairing = ReleaseDeps['pairing'];

function make(
  options: {
    persona?: PersonaData;
    nonce?: () => Promise<Hex>;
    laterNonce?: () => Promise<Hex>;
    readers?: ChainReader[] | null;
    core?: Partial<VaultCore>;
    sheet?: MessageOutcome;
    pairing?: Partial<Pairing>;
    sent?: SigningOutcome;
    account?: Address;
  } = {},
) {
  const persona = createStore(options.persona ?? saveVault(emptyPersona, record));
  let now = 5_000_000;
  let reads = 0;
  const nonce = options.nonce ?? (() => Promise.resolve(word(7n)));
  const nonceNow = (): Promise<Hex> => {
    reads += 1;
    return reads <= 2 || options.laterNonce === undefined ? nonce() : options.laterNonce();
  };
  const readers =
    options.readers === undefined ? [reader(nonceNow), reader(nonceNow)] : options.readers;
  const signed: unknown[] = [];
  const requested: unknown[] = [];
  const answered: unknown[] = [];
  const exec: unknown[] = [];
  const signer = fakeSigner(options.sent ?? { kind: 'signed', rawTransaction: '0x02aa' });
  const deps: ReleaseDeps = {
    chain: found,
    account: {
      signer: { kind: 'derived', index: 0 },
      address: options.account ?? owner,
      name: 'Main',
    },
    access: accessWith(readers ?? []),
    vaultCore: {
      ...unavailableVaultCore,
      verify: () => ({ kind: 'protected' }),
      execCall: (tx, owners, signatures) => {
        exec.push({ tx, owners, signatures });
        return { to: safe, data: '0xe0ec', value: 0n };
      },
      ...options.core,
    },
    vaultSigner: {
      signSafeTx: (request) => {
        signed.push(request);
        return Promise.resolve(options.sheet ?? { kind: 'signed', signature: ownerSignature });
      },
    },
    signer,
    persona,
    pairing: {
      pairRelease: (chainId, tx, signature) => {
        requested.push({ chainId, tx, signature });
        return Promise.resolve({ status: 'ok', parts: ['vgp1:1/2:a', 'vgp1:2/2:b'] });
      },
      pairReleaseAccept: (chainId, tx, parts) => {
        answered.push({ chainId, tx, parts });
        return Promise.resolve({ status: 'accepted', signature: guardianSignature });
      },
      ...options.pairing,
    },
    nowMs: () => now,
    wait: () => Promise.resolve(),
  };
  const controller = createReleaseController(deps);
  return {
    controller,
    signed,
    requested,
    answered,
    exec,
    signer,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const withdrawal = { to: recipient, value: 10n ** 15n, data: '0x' } as const;

const failure = (
  reason: PairFailureReason,
): Promise<{ status: 'failed'; reason: PairFailureReason }> =>
  Promise.resolve({ status: 'failed', reason });

describe('starting a release on the main phone', () => {
  it('signs the Safe transaction at the nonce the chain holds and hands it to the guardian', async () => {
    const t = make();
    await t.controller.start(withdrawal);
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
    expect(t.requested).toEqual([
      {
        chainId: '84532',
        tx: {
          safe,
          to: recipient,
          value: '1000000000000000',
          data: '',
          operation: 'call',
          nonce: '7',
        },
        signature: ownerSignature,
      },
    ]);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'waiting',
      parts: ['vgp1:1/2:a', 'vgp1:2/2:b'],
      expiresAtMs: 5_000_000 + releaseWindowMs,
    });
  });

  it('sends call data as lowercase hex without a prefix', async () => {
    const t = make();
    await t.controller.start({ ...withdrawal, data: '0xA9059CBB00' });
    expect(t.requested).toMatchObject([{ tx: { data: 'a9059cbb00' } }]);
  });

  it('has nothing to release from when this persona has no vault, as in the decoy', async () => {
    const t = make({ persona: emptyPersona });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(t.signed).toEqual([]);
  });

  it('does not use a vault another account owns', async () => {
    const t = make({ account: guardian });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(t.signed).toEqual([]);
  });

  it('asks for nothing while offline', async () => {
    const t = make({ readers: null });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(t.signed).toEqual([]);
  });

  it('does not sign for a vault the chain does not show as planned', async () => {
    const t = make({ core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) } });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(t.signed).toEqual([]);
  });

  it('treats a vault that cannot be read as offline', async () => {
    const t = make({ core: { verify: () => ({ kind: 'error' }) } });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
  });

  it('reads again when one source fails for a moment, as public nodes do under load', async () => {
    let calls = 0;
    const flaky = reader(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('busy')) : Promise.resolve(word(7n));
    });
    const t = make({ readers: [flaky, reader(() => Promise.resolve(word(7n)))] });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage.kind).toBe('waiting');
  });

  it('does not sign at a nonce the two sources disagree on or cannot give', async () => {
    const split = make({
      readers: [reader(() => Promise.resolve(word(7n))), reader(() => Promise.resolve(word(8n)))],
    });
    await split.controller.start(withdrawal);
    expect(split.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    const down = make({ nonce: () => Promise.reject(new Error('down')) });
    await down.controller.start(withdrawal);
    expect(down.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(split.signed).toEqual([]);
    expect(down.signed).toEqual([]);
  });

  it.each([
    [{ kind: 'cancelled' }, 'cancelled'],
    [{ kind: 'locked' }, 'locked'],
    [{ kind: 'unavailable' }, 'unavailable'],
  ] as const)('ends when the owner sheet says %j', async (sheet, reason) => {
    const t = make({ sheet });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason });
    expect(t.requested).toEqual([]);
  });

  it('keeps the core reasons when the sheet blocks it', async () => {
    const t = make({ sheet: { kind: 'blocked', reasons: ['safe_refund_params'] } });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'failed',
      reason: 'blocked',
      reasons: ['safe_refund_params'],
    });
  });

  it.each([
    ['locked', 'locked'],
    ['not_available', 'unavailable'],
    ['plan_mismatch', 'unavailable'],
    ['bad_params', 'mismatch'],
    ['bad_signature', 'tampered'],
    ['too_large', 'unreadable'],
    ['internal', 'failed'],
  ] as const)('maps the signer failure %s to %s', async (reason, expected) => {
    const t = make({ pairing: { pairRelease: () => failure(reason) } });
    await t.controller.start(withdrawal);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: expected });
  });

  it('ignores a second start while one is waiting', async () => {
    const t = make();
    await t.controller.start(withdrawal);
    await t.controller.start({ ...withdrawal, value: 1n });
    expect(t.signed).toHaveLength(1);
  });

  it('forgets the request when the user gives up waiting', async () => {
    const t = make();
    await t.controller.start(withdrawal);
    t.controller.cancel();
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.answered).toEqual([]);
  });
});

describe('the guardian answers', () => {
  async function waiting(options: Parameters<typeof make>[0] = {}) {
    const t = make(options);
    await t.controller.start(withdrawal);
    return t;
  }

  it('sends the transaction both owners signed, owners in the recorded order', async () => {
    const t = await waiting();
    await t.controller.accept(['vgp1:1/1:answer']);
    expect(t.answered).toEqual([
      {
        chainId: '84532',
        tx: expect.objectContaining({ safe, to: recipient, nonce: '7' }) as unknown,
        parts: ['vgp1:1/1:answer'],
      },
    ]);
    expect(t.exec).toEqual([
      {
        tx: expect.objectContaining({ nonce: 7n }) as unknown,
        owners: [owner, guardian],
        signatures: [
          { signer: owner, signature: ownerSignature },
          { signer: guardian, signature: `0x${guardianSignature}` },
        ],
      },
    ]);
    expect(t.signer.requests).toHaveLength(1);
    const request = t.signer.requests[0];
    expect(parseTransaction(request?.unsignedTransaction ?? '0x')).toMatchObject({
      to: safe,
      data: '0xe0ec',
    });
    expect(request?.signer).toEqual({ kind: 'derived', index: 0 });
    expect(t.controller.state.get().stage.kind).toBe('sent');
  });

  it('is waiting for the guardian until the window ends, then the request is expired', async () => {
    const t = await waiting();
    t.advance(releaseWindowMs - 1);
    t.controller.expireIfDue();
    expect(t.controller.state.get().stage.kind).toBe('waiting');
    t.advance(1);
    t.controller.expireIfDue();
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'expired' });
  });

  it('does not take an answer after the window, and the old request cannot be revived', async () => {
    const t = await waiting();
    t.advance(releaseWindowMs);
    await t.controller.accept(['vgp1:1/1:late']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'expired' });
    expect(t.answered).toEqual([]);
    await t.controller.accept(['vgp1:1/1:late']);
    expect(t.signer.requests).toEqual([]);
  });

  it.each([
    ['bad_signature', 'tampered'],
    ['commit_mismatch', 'tampered'],
    ['bad_frame', 'unreadable'],
    ['incomplete', 'unreadable'],
    ['malformed', 'unreadable'],
  ] as const)(
    'keeps waiting and sends nothing when the answer is refused as %s',
    async (reason, notice) => {
      const t = await waiting({ pairing: { pairReleaseAccept: () => failure(reason) } });
      await t.controller.accept(['vgp1:1/1:x']);
      expect(t.controller.state.get().stage.kind).toBe('waiting');
      expect(t.controller.state.get().notice).toBe(notice);
      expect(t.signer.requests).toEqual([]);
    },
  );

  it('ends when the signer is locked or the pairing is gone', async () => {
    const locked = await waiting({ pairing: { pairReleaseAccept: () => failure('locked') } });
    await locked.controller.accept(['vgp1:1/1:x']);
    expect(locked.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'locked' });
    const gone = await waiting({ pairing: { pairReleaseAccept: () => failure('not_available') } });
    await gone.controller.accept(['vgp1:1/1:x']);
    expect(gone.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'unavailable' });
  });

  it('does not send when the Safe nonce moved after the request was signed', async () => {
    const t = await waiting({ laterNonce: () => Promise.resolve(word(8n)) });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'stale' });
    expect(t.signer.requests).toEqual([]);
  });

  it('does not send when the nonce cannot be read again', async () => {
    const t = await waiting({ laterNonce: () => Promise.reject(new Error('down')) });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'offline' });
    expect(t.signer.requests).toEqual([]);
  });

  it('does not send when the core refuses the signature set', async () => {
    const t = await waiting({ core: { execCall: () => null } });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason: 'tampered' });
    expect(t.signer.requests).toEqual([]);
  });

  it.each([
    [{ kind: 'cancelled' }, 'cancelled'],
    [{ kind: 'locked' }, 'locked'],
    [{ kind: 'unavailable' }, 'unavailable'],
  ] as const)('ends when sending the final transaction is %j', async (sent, reason) => {
    const t = await waiting({ sent });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.controller.state.get().stage).toEqual({ kind: 'failed', reason });
  });

  it('keeps the core reasons when the final transaction is blocked', async () => {
    const t = await waiting({ sent: { kind: 'blocked', reasons: ['delay_bypass'] } });
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.controller.state.get().stage).toEqual({
      kind: 'failed',
      reason: 'blocked',
      reasons: ['delay_bypass'],
    });
  });

  it('is not sent twice by a repeated answer', async () => {
    const t = await waiting();
    await t.controller.accept(['vgp1:1/1:x']);
    await t.controller.accept(['vgp1:1/1:x']);
    expect(t.signer.requests).toHaveLength(1);
  });

  it('can start again after it ended', async () => {
    const t = make({ sheet: { kind: 'cancelled' } });
    await t.controller.start(withdrawal);
    t.controller.dismiss();
    expect(t.controller.state.get().stage).toEqual({ kind: 'idle' });
  });
});

describe('a withdrawal that is not from this answer', () => {
  it('does not accept an answer through a different request than the one waiting', async () => {
    // The native signer checks the hash; here the guardian's answer is refused as for another request.
    const refused: () => Promise<ReleaseAcceptResult> = () => failure('bad_signature');
    const t = make({ pairing: { pairReleaseAccept: refused } });
    await t.controller.start(withdrawal);
    await t.controller.accept(['vgp1:1/1:replayed']);
    expect(t.signer.requests).toEqual([]);
    expect(t.controller.state.get().notice).toBe('tampered');
  });
});

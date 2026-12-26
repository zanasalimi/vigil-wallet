import { fakeReader } from '../../test/fakes/reader';
import { walletIdOf } from '../../test/fakes/wallets';
import { fakeSigner } from '../../test/fakes/signer';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { createStore } from '../store/store';
import { emptyPersona } from '../store/persona';
import { broadcastSend, checksReuseMs, executeSend, signSend } from './execute';
import type { PreparedSend, SendDraft } from './prepare';

const from = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const to = '0x1111111111111111111111111111111111111111';
const raw = '0x02f86a';

const draft: SendDraft = {
  chain: chainById(11155111),
  from,
  recipient: to,
  asset: { kind: 'native' },
  amount: 10n ** 17n,
  recipientIsPlainAddress: true,
  cautions: [],
};

const prepared: PreparedSend = {
  nonce: 7,
  gasLimit: 21_000n,
  maxFeePerGas: 30n,
  maxPriorityFeePerGas: 2n,
  l1FeeBuffer: 0n,
  maxTotalFee: 630_000n,
  unsignedTransaction: '0x02',
  cautions: ['address_lookalike'],
  request: {
    chainId: 11155111,
    unsignedTransaction: '0x02',
    assets: [],
    head: null,
    l1FeeEstimate: null,
    cautions: ['address_lookalike'],
  },
};

function setup(broadcast: () => Promise<`0x${string}`>) {
  const reader = fakeReader('a', { broadcast });
  const access: ChainAccess = {
    signingPair: () => null,
    display: () => [reader],
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
  return { access, persona: createStore(emptyPersona) };
}

const signer = walletIdOf(0);

describe('executeSend', () => {
  it('signs, broadcasts and records the send with its raw transaction', async () => {
    const { access, persona } = setup(() => Promise.resolve('0x1'));
    const fake = fakeSigner({ kind: 'signed', rawTransaction: raw });
    const result = await executeSend(
      { access, signer: fake, persona, nowMs: () => 5000 },
      { draft, prepared, walletId: signer, recipientName: 'ali.eth', symbol: 'ETH', decimals: 18 },
    );
    expect(result.kind).toBe('sent');
    expect(fake.requests[0]).toMatchObject({
      walletId: signer,
      chainId: 11155111,
      cautions: ['address_lookalike'],
    });
    expect(persona.get().sent[0]).toMatchObject({
      nonce: 7,
      to,
      recipientName: 'ali.eth',
      rawTransaction: raw,
      status: 'pending',
      sentAtMs: 5000,
      kind: 'send',
    });
    expect(persona.get().ensLast['ali.eth']).toBe(to);
  });

  describe('simulation verdict', () => {
    const verdict = { envelope: 'e30=', requestHash: 'abcd', minBlock: '100' };

    it('asks for a verdict for the exact bytes and hands it to the signer', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const asked: unknown[] = [];
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          verdict: (query) => {
            asked.push(query);
            return Promise.resolve({ ok: true, verdict, implementations: [] });
          },
        },
        {
          draft,
          prepared: { ...prepared, headBlock: 164n },
          walletId: signer,
          recipientName: null,
          symbol: 'ETH',
          decimals: 18,
        },
      );
      expect(asked).toEqual([
        { chainId: 11155111, from, unsignedTransaction: '0x02', headBlock: 164n },
      ]);
      expect(fake.requests[0]?.verdicts).toEqual([verdict]);
    });

    it('still opens the signer, with no verdict, when the backend gave none', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const result = await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          verdict: () => Promise.resolve({ ok: false, reason: 'timeout' }),
        },
        { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
      );
      expect(result.kind).toBe('cancelled');
      expect(fake.requests[0]?.verdicts).toEqual([]);
    });

    it('treats a verdict request that throws like a missing verdict', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          verdict: () => Promise.reject(new Error('boom')),
        },
        { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
      );
      expect(fake.requests[0]?.verdicts).toEqual([]);
    });

    it('sends no verdicts field when no backend is configured', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      await executeSend(
        { access, signer: fake, persona, nowMs: () => 0 },
        { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
      );
      expect(fake.requests[0]?.verdicts).toEqual([]);
    });
  });

  describe('answers from the checks stage', () => {
    it('uses them as they are and does not ask the backend a second time', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const asked: unknown[] = [];
      const answer = { envelope: 'e30=', requestHash: 'abcd', minBlock: '100' };
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          verdict: (query) => {
            asked.push(query);
            return Promise.resolve({ ok: false, reason: 'timeout' });
          },
        },
        {
          draft,
          prepared,
          walletId: signer,
          recipientName: null,
          symbol: 'ETH',
          decimals: 18,
          checks: {
            verdict: { ok: true, verdict: answer, implementations: [] },
            riskVerdicts: [],
            checkedAtMs: 0,
          },
        },
      );
      expect(asked).toEqual([]);
      expect(fake.requests[0]?.verdicts).toEqual([answer]);
    });

    it('asks again when they are older than the server lets an answer live', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const asked: unknown[] = [];
      const old = { envelope: 'b2xk', requestHash: 'abcd', minBlock: '100' };
      const fresh = { envelope: 'bmV3', requestHash: 'abcd', minBlock: '100' };
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => checksReuseMs,
          verdict: (query) => {
            asked.push(query);
            return Promise.resolve({ ok: true, verdict: fresh, implementations: [] });
          },
        },
        {
          draft,
          prepared,
          walletId: signer,
          recipientName: null,
          symbol: 'ETH',
          decimals: 18,
          checks: {
            verdict: { ok: true, verdict: old, implementations: [] },
            riskVerdicts: [],
            checkedAtMs: 0,
          },
        },
      );
      expect(asked).toHaveLength(1);
      expect(fake.requests[0]?.verdicts).toEqual([fresh]);
    });
  });

  describe('risk verdicts', () => {
    it('opens the signer with no risk answers when the core cannot name the subjects', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const result = await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          riskSubjects: () => {
            throw new Error('core');
          },
          risk: () => Promise.reject(new Error('not asked')),
        },
        { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
      );
      expect(result.kind).toBe('cancelled');
      expect(fake.requests[0]?.verdicts).toEqual([]);
    });

    const simulation = { envelope: 'c2lt', requestHash: '01', minBlock: '100' };
    const target = { envelope: 'dGFy', requestHash: '02', minBlock: '100' };

    it('asks about every address the core names and hands the answers to the signer', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      const subjectsAsked: unknown[] = [];
      const riskAsked: unknown[] = [];
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          verdict: () => Promise.resolve({ ok: true, verdict: simulation, implementations: [] }),
          riskSubjects: (request) => {
            subjectsAsked.push(request);
            return [{ address: to, role: 'target' }];
          },
          risk: (query) => {
            riskAsked.push(query);
            return Promise.resolve({ ok: true, verdict: target });
          },
        },
        {
          draft,
          prepared: { ...prepared, headBlock: 164n },
          walletId: signer,
          recipientName: null,
          symbol: 'ETH',
          decimals: 18,
        },
      );
      expect(subjectsAsked).toEqual([
        { kind: 'transaction', chainId: 11155111, from, unsignedTransaction: '0x02' },
      ]);
      expect(riskAsked).toEqual([
        { chainId: 11155111, address: to, role: 'target', headBlock: 164n },
      ]);
      expect(fake.requests[0]?.verdicts).toEqual([simulation, target]);
    });

    it('leaves out a risk answer that failed or threw, so the core treats it as unchecked', async () => {
      const { access, persona } = setup(() => Promise.resolve('0x1'));
      const fake = fakeSigner({ kind: 'cancelled' });
      await executeSend(
        {
          access,
          signer: fake,
          persona,
          nowMs: () => 0,
          riskSubjects: () => [
            { address: to, role: 'target' },
            { address: from, role: 'recipient' },
          ],
          risk: (query) =>
            query.role === 'target'
              ? Promise.resolve({ ok: false, reason: 'timeout' })
              : Promise.reject(new Error('boom')),
        },
        {
          draft,
          prepared: { ...prepared, headBlock: 164n },
          walletId: signer,
          recipientName: null,
          symbol: 'ETH',
          decimals: 18,
        },
      );
      expect(fake.requests[0]?.verdicts).toEqual([]);
    });
  });

  it.each([
    [{ kind: 'cancelled' }, 'cancelled'],
    [{ kind: 'locked' }, 'locked'],
    [{ kind: 'unavailable' }, 'unavailable'],
    [{ kind: 'blocked', reasons: ['intent_mismatch'] }, 'blocked'],
  ] as const)('stops without sending when the signer answers %j', async (outcome, kind) => {
    const broadcast = jest.fn(() => Promise.resolve('0x1' as const));
    const { access, persona } = setup(broadcast);
    const result = await executeSend(
      { access, signer: fakeSigner(outcome), persona, nowMs: () => 0 },
      { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
    );
    expect(result.kind).toBe(kind);
    expect(broadcast).not.toHaveBeenCalled();
    expect(persona.get().sent).toHaveLength(0);
  });

  it('keeps the inputs and records nothing when the broadcast fails', async () => {
    const { access, persona } = setup(() => Promise.reject(new Error('nonce too low')));
    const result = await executeSend(
      {
        access,
        signer: fakeSigner({ kind: 'signed', rawTransaction: raw }),
        persona,
        nowMs: () => 0,
      },
      { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
    );
    expect(result).toEqual({ kind: 'broadcast-failed', reason: 'slot-used' });
    expect(persona.get().sent).toHaveLength(0);
  });
});

describe('executeSend before broadcast', () => {
  // A token send runs the token's code. When that code is a proxy, or the recipient is an
  // EIP-7702 account, the simulation names what it ran; if that changed by the time the person
  // signed, the dapp path refuses to broadcast and the wallet's own send must too.
  it('does not broadcast when an account the simulation ran now runs other code', async () => {
    const proxy = '0x2222222222222222222222222222222222222222';
    const before = '0x3333333333333333333333333333333333333333';
    const after = '0x4444444444444444444444444444444444444444';
    const broadcasts: string[] = [];
    const reader = fakeReader('a', {
      broadcast: (signed) => {
        broadcasts.push(signed);
        return Promise.resolve('0x1');
      },
      storageAt: () => Promise.resolve(`0x${'0'.repeat(24)}${after.slice(2)}` as const),
      code: () => Promise.resolve(`0xef0100${after.slice(2)}` as const),
    });
    const access: ChainAccess = {
      signingPair: () => [reader, reader],
      display: () => [reader, reader],
      ensPair: () => null,
      allDown: () => false,
      setUserUrls: () => undefined,
      probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
    };
    const result = await executeSend(
      {
        access,
        signer: fakeSigner({ kind: 'signed', rawTransaction: raw }),
        persona: createStore(emptyPersona),
        nowMs: () => 0,
        verdict: () =>
          Promise.resolve({
            ok: true,
            verdict: { envelope: 'e30=', requestHash: 'abcd', minBlock: '100' },
            implementations: [{ proxy, implementation: before }],
          }),
      },
      { draft, prepared, walletId: signer, recipientName: null, symbol: 'ETH', decimals: 18 },
    );
    expect(broadcasts).toEqual([]);
    expect(result.kind).not.toBe('sent');
  });
});

describe('signSend and broadcastSend', () => {
  const input = {
    draft,
    prepared,
    walletId: signer,
    recipientName: null,
    symbol: 'ETH',
    decimals: 18,
  };

  it('signs without broadcasting or recording anything', async () => {
    const { access, persona } = setup(() => Promise.reject(new Error('must not broadcast')));
    const result = await signSend(
      {
        access,
        signer: fakeSigner({ kind: 'signed', rawTransaction: raw }),
        persona,
        nowMs: () => 0,
      },
      input,
    );
    expect(result).toMatchObject({ kind: 'signed', signed: { rawTransaction: raw } });
    expect(persona.get().sent).toEqual([]);
  });

  it('passes a cancelled sheet through with nothing to broadcast', async () => {
    const { access, persona } = setup(() => Promise.resolve('0x1'));
    const result = await signSend(
      { access, signer: fakeSigner({ kind: 'cancelled' }), persona, nowMs: () => 0 },
      input,
    );
    expect(result).toEqual({ kind: 'cancelled' });
  });

  it('broadcasts what was signed and records the send', async () => {
    const { access, persona } = setup(() => Promise.resolve('0x1'));
    const result = await broadcastSend(
      { access, signer: fakeSigner({ kind: 'cancelled' }), persona, nowMs: () => 9 },
      input,
      { rawTransaction: raw, checks: { verdict: null, riskVerdicts: [] } },
    );
    expect(result.kind).toBe('sent');
    expect(persona.get().sent[0]).toMatchObject({ rawTransaction: raw, sentAtMs: 9 });
  });
});

import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { NativeSigning } from './native';
import { createSigningService } from './service';
import type { TransactionRequest } from './signer';

jest.mock('../send/prepare', () => ({ prepareCall: jest.fn() }));
jest.mock('../send/broadcast', () => ({ broadcastTransaction: jest.fn() }));

const prepare = jest.mocked(prepareCall);
const broadcast = jest.mocked(broadcastTransaction);

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const recipient = '0x1111111111111111111111111111111111111111';
const requester = { kind: 'dapp', domain: 'app.example.org', verified: true } as const;
const access: ChainAccess = {
  signingPair: () => null,
  display: () => [],
  ensPair: () => null,
  allDown: () => false,
};

const prepared = {
  request: {
    chainId: 11155111,
    unsignedTransaction: '0x02',
    assets: [],
    head: null,
    l1FeeEstimate: null,
    cautions: [],
  },
} as never;

function signing(overrides: Partial<NativeSigning> = {}) {
  const requests: TransactionRequest[] = [];
  const native: NativeSigning = {
    accounts: () => Promise.resolve([{ signer: { kind: 'derived', index: 0 }, address: account }]),
    requestSignature: (request) => {
      requests.push(request);
      return Promise.resolve({ kind: 'signed', rawTransaction: '0x02ab' });
    },
    signMessage: () => Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` }),
    ...overrides,
  };
  return { native, requests };
}

const input = (transaction: Record<string, unknown>, chainId = 11155111) => ({
  requester,
  account,
  chainId,
  transaction,
});

beforeEach(() => {
  prepare.mockReset();
  broadcast.mockReset();
  prepare.mockResolvedValue({ ok: true, prepared });
  broadcast.mockResolvedValue({ ok: true, hash: '0xhash' });
});

describe('signing service, transactions', () => {
  it('prepares the call from the chain, signs natively and broadcasts', async () => {
    const { native, requests } = signing();
    const outcome = await createSigningService({ signing: native, access }).sendTransaction(
      input({ to: recipient, value: '0x10', data: '0xabcd', gas: '0x1', maxFeePerGas: '0x9' }),
    );
    expect(outcome).toEqual({ status: 'signed', result: '0xhash' });
    expect(prepare).toHaveBeenCalledWith(
      access,
      expect.objectContaining({
        from: account,
        call: { to: recipient, value: 16n, data: '0xabcd' },
        nativeToPlainAddress: false,
      }),
    );
    expect(requests[0]?.requester).toEqual(requester);
    expect(requests[0]?.signer).toEqual({ kind: 'derived', index: 0 });
  });

  it('ignores the fees and gas the dapp suggested', async () => {
    const { native } = signing();
    await createSigningService({ signing: native, access }).sendTransaction(
      input({ to: recipient, gas: '0xffffff', maxFeePerGas: '0xffffffffff' }),
    );
    const draft = prepare.mock.calls[0]?.[1];
    expect(
      JSON.stringify(draft, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
    ).not.toMatch(/ffffff/);
  });

  it('reads the data from `input` when `data` is absent', async () => {
    const { native } = signing();
    await createSigningService({ signing: native, access }).sendTransaction(
      input({ to: recipient, input: '0x1234' }),
    );
    expect(prepare.mock.calls[0]?.[1].call.data).toBe('0x1234');
  });

  it.each([
    ['a malformed value', { to: recipient, value: 'ten' }],
    ['an odd-length data field', { to: recipient, data: '0xabc' }],
    ['non-hex data', { to: recipient, data: '0xzz' }],
    ['a missing recipient', { value: '0x1' }],
    ['a bad recipient', { to: '0x12' }],
    ['a negative value', { to: recipient, value: '-1' }],
  ])('refuses %s without opening the sheet', async (_name, transaction) => {
    const { native, requests } = signing();
    const outcome = await createSigningService({ signing: native, access }).sendTransaction(
      input(transaction),
    );
    expect(outcome).toEqual({ status: 'refused' });
    expect(requests).toEqual([]);
  });

  it('refuses a chain the app does not support', async () => {
    const { native } = signing();
    expect(
      await createSigningService({ signing: native, access }).sendTransaction(
        input({ to: recipient }, 999_999),
      ),
    ).toEqual({ status: 'refused' });
  });

  it('refuses an account the signer does not hold', async () => {
    const { native, requests } = signing({ accounts: () => Promise.resolve([]) });
    expect(
      await createSigningService({ signing: native, access }).sendTransaction(
        input({ to: recipient }),
      ),
    ).toEqual({ status: 'refused' });
    expect(requests).toEqual([]);
  });

  it('matches the account case-insensitively', async () => {
    const { native } = signing();
    const outcome = await createSigningService({ signing: native, access }).sendTransaction({
      ...input({ to: recipient }),
      account: account.toLowerCase(),
    });
    expect(outcome.status).toBe('signed');
  });

  it('refuses when the chain cannot be read or the call would fail', async () => {
    const { native, requests } = signing();
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'unreachable' } });
    const service = createSigningService({ signing: native, access });
    expect(await service.sendTransaction(input({ to: recipient }))).toEqual({ status: 'refused' });
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'would-fail', reason: 'nope' } });
    expect(await service.sendTransaction(input({ to: recipient }))).toEqual({ status: 'refused' });
    expect(requests).toEqual([]);
  });

  it('reports a user rejection as rejected and anything else as refused', async () => {
    const run = (kind: 'cancelled' | 'locked' | 'unavailable') =>
      createSigningService({
        signing: signing({ requestSignature: () => Promise.resolve({ kind }) }).native,
        access,
      }).sendTransaction(input({ to: recipient }));
    expect(await run('cancelled')).toEqual({ status: 'rejected' });
    expect(await run('locked')).toEqual({ status: 'refused' });
    expect(await run('unavailable')).toEqual({ status: 'refused' });
    expect(
      await createSigningService({
        signing: signing({
          requestSignature: () => Promise.resolve({ kind: 'blocked', reasons: ['x'] }),
        }).native,
        access,
      }).sendTransaction(input({ to: recipient })),
    ).toEqual({ status: 'refused' });
  });

  it('does not report success when the broadcast failed', async () => {
    broadcast.mockResolvedValue({ ok: false, reason: 'unreachable' });
    const { native } = signing();
    expect(
      await createSigningService({ signing: native, access }).sendTransaction(
        input({ to: recipient }),
      ),
    ).toEqual({ status: 'refused' });
  });
});

describe('signing service, personal messages', () => {
  const message = { requester, account, chainId: 11155111, messageHex: '68656c6c6f' };

  it('returns the signature', async () => {
    const { native } = signing();
    expect(
      await createSigningService({ signing: native, access }).signPersonalMessage(message),
    ).toEqual({ status: 'signed', result: `0x${'ab'.repeat(65)}` });
  });

  it('maps rejection and refusal', async () => {
    const run = (outcome: Awaited<ReturnType<NativeSigning['signMessage']>>) =>
      createSigningService({
        signing: signing({ signMessage: () => Promise.resolve(outcome) }).native,
        access,
      }).signPersonalMessage(message);
    expect(await run({ kind: 'cancelled' })).toEqual({ status: 'rejected' });
    expect(await run({ kind: 'blocked', reasons: ['x'] })).toEqual({ status: 'refused' });
    expect(await run({ kind: 'unavailable' })).toEqual({ status: 'refused' });
  });

  it('refuses an account the signer does not hold', async () => {
    const { native } = signing({ accounts: () => Promise.resolve([]) });
    expect(
      await createSigningService({ signing: native, access }).signPersonalMessage(message),
    ).toEqual({ status: 'refused' });
  });
});

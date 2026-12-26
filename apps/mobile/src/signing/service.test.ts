import { encodeAbiParameters, encodeFunctionData, parseAbi, type Hex } from 'viem';

import { signerAccount, walletIdOf } from '../../test/fakes/wallets';
import { fakeReader } from '../../test/fakes/reader';

import type { ChainAccess } from '../rpc/access';
import { broadcastTransaction } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { DappSigning } from './native';
import { implementationChanged } from './implementation';
import type { LimitQuestion, SigningPrompts } from './prompts';
import type { RiskSubject } from './riskSubjects';
import { createSigningService } from './service';
import type { TransactionRequest } from './signer';
import { permit2 } from '../approvals/confirm';

jest.mock('../send/prepare', () => ({
  ...jest.requireActual<object>('../send/prepare'),
  prepareCall: jest.fn(),
}));
jest.mock('../send/broadcast', () => ({ broadcastTransaction: jest.fn() }));
jest.mock('./implementation', () => ({ implementationChanged: jest.fn() }));

const prepare = jest.mocked(prepareCall);
const broadcast = jest.mocked(broadcastTransaction);
const upgraded = jest.mocked(implementationChanged);

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const recipient = '0x1111111111111111111111111111111111111111';
const requester = { kind: 'dapp', domain: 'app.example.org', verified: true } as const;
const access: ChainAccess = {
  signingPair: () => null,
  display: () => [],
  ensPair: () => null,
  allDown: () => false,
  setUserUrls: () => undefined,
  probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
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

function signing(overrides: Partial<DappSigning> = {}) {
  const requests: TransactionRequest[] = [];
  const native: DappSigning = {
    accounts: () => Promise.resolve([signerAccount(0, account)]),
    requestSignature: (request) => {
      requests.push(request);
      return Promise.resolve({ kind: 'signed', rawTransaction: '0x02ab' });
    },
    signMessage: () => Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` }),
    signTypedData: () => Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` }),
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
  upgraded.mockReset();
  upgraded.mockResolvedValue(false);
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
    expect(requests[0]?.walletId).toEqual(walletIdOf(0));
  });

  it('starts the read before the sheet again when asked, and signs once', async () => {
    const { native, requests } = signing();
    let ask: () => void = () => undefined;
    let stopped = 0;
    const retry = {
      subscribe: (listener: () => void) => {
        ask = listener;
        return () => {
          stopped += 1;
        };
      },
    };
    let release: (value: Awaited<ReturnType<typeof prepareCall>>) => void = () => undefined;
    prepare.mockReset();
    prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    prepare.mockResolvedValue({ ok: true, prepared });
    const pending = createSigningService({ signing: native, access }).sendTransaction({
      ...input({ to: recipient }),
      retry,
    });
    while (prepare.mock.calls.length === 0) await Promise.resolve();
    ask();
    const outcome = await pending;
    release({ ok: false, reason: { kind: 'would-fail', reason: null } });
    expect(outcome).toEqual({ status: 'signed', result: '0xhash' });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(stopped).toBeGreaterThan(0);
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

  it('never lets the dapp gas and fees reach the draft or the request sent to the signer', async () => {
    const { native, requests } = signing();
    await createSigningService({ signing: native, access }).sendTransaction(
      input({
        to: recipient,
        gas: '0xabcde1',
        gasPrice: '0xabcde2',
        maxFeePerGas: '0xabcde3',
        maxPriorityFeePerGas: '0xabcde4',
        chainId: '0xabcde5',
      }),
    );
    const seen = JSON.stringify([prepare.mock.calls[0]?.[1], requests], (_k, v: unknown) =>
      typeof v === 'bigint' ? String(v) : v,
    );
    expect(requests).toHaveLength(1);
    expect(seen).not.toMatch(/abcde/i);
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
    expect(outcome).toEqual({ status: 'refused', reason: 'request_invalid' });
    expect(requests).toEqual([]);
  });

  it('refuses a chain the app does not support', async () => {
    const { native } = signing();
    expect(
      await createSigningService({ signing: native, access }).sendTransaction(
        input({ to: recipient }, 999_999),
      ),
    ).toEqual({ status: 'refused', reason: 'request_invalid' });
  });

  it('refuses an account the signer does not hold', async () => {
    const { native, requests } = signing({ accounts: () => Promise.resolve([]) });
    expect(
      await createSigningService({ signing: native, access }).sendTransaction(
        input({ to: recipient }),
      ),
    ).toEqual({ status: 'refused', reason: 'signing_unavailable' });
    expect(requests).toEqual([]);
  });

  it('signs with the wallet the request is bound to, and names it to the signer', async () => {
    const { native, requests } = signing();
    await createSigningService({ signing: native, access }).sendTransaction({
      ...input({ to: recipient }),
      walletId: walletIdOf(0),
    });
    expect(requests[0]?.walletId).toBe(walletIdOf(0));
  });

  it('refuses a request bound to a wallet that does not hold the account, or is not listed', async () => {
    const { native, requests } = signing();
    const service = createSigningService({ signing: native, access });
    for (const walletId of [walletIdOf(5)]) {
      expect(await service.sendTransaction({ ...input({ to: recipient }), walletId })).toEqual({
        status: 'refused',
        reason: 'signing_unavailable',
      });
    }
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
    const sleep = () => Promise.resolve();
    const service = createSigningService({ signing: native, access, sleep });
    expect(await service.sendTransaction(input({ to: recipient }))).toEqual({
      status: 'refused',
      reason: 'network_unreachable',
    });
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'would-fail', reason: 'nope' } });
    expect(await service.sendTransaction(input({ to: recipient }))).toEqual({
      status: 'refused',
      reason: 'would_fail',
    });
    expect(requests).toEqual([]);
  });

  it('says why a swap that would fail on chain is not shown', async () => {
    // The fixture s7-swap-hidden-recipient reverts for an account without the input token, so no
    // transaction can be built for the sheet. That used to end as a silent rejection.
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'would-fail', reason: null } });
    const { native, requests } = signing();
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts(),
    }).sendTransaction(input({ to: recipient, data: '0x04e45aaf' }));
    expect(outcome).toEqual({ status: 'refused', reason: 'would_fail' });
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
    expect(await run('unavailable')).toEqual({ status: 'refused', reason: 'signing_unavailable' });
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
    ).toEqual({ status: 'refused', reason: 'send_failed' });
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
    const run = (outcome: Awaited<ReturnType<DappSigning['signMessage']>>) =>
      createSigningService({
        signing: signing({ signMessage: () => Promise.resolve(outcome) }).native,
        access,
      }).signPersonalMessage(message);
    expect(await run({ kind: 'cancelled' })).toEqual({ status: 'rejected' });
    expect(await run({ kind: 'blocked', reasons: ['x'] })).toEqual({ status: 'refused' });
    expect(await run({ kind: 'unavailable' })).toEqual({
      status: 'refused',
      reason: 'signing_unavailable',
    });
  });

  it('refuses an account the signer does not hold', async () => {
    const { native } = signing({ accounts: () => Promise.resolve([]) });
    expect(
      await createSigningService({ signing: native, access }).signPersonalMessage(message),
    ).toEqual({ status: 'refused', reason: 'signing_unavailable' });
  });
});

function prompts(overrides: Partial<SigningPrompts> = {}): SigningPrompts {
  return {
    limitApproval: () => Promise.resolve({ kind: 'unlimited' }),
    implementationChanged: () => Promise.resolve(),
    ...overrides,
  };
}

describe('signing service, intent', () => {
  it('sends no intent: the question is asked and compared inside the native sheet', async () => {
    const { native, requests } = signing();
    await createSigningService({ signing: native, access, prompts: prompts() }).sendTransaction(
      input({ to: recipient }),
    );
    expect(requests[0]).not.toHaveProperty('intent');
  });

  it('does not retry a blocked mismatch from the app', async () => {
    const { native } = signing({
      requestSignature: () => Promise.resolve({ kind: 'blocked', reasons: ['intent_mismatch'] }),
    });
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts(),
    }).sendTransaction(input({ to: recipient }));
    expect(outcome.status).toBe('refused');
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe('signing service, exact amount', () => {
  const token = '0x2222222222222222222222222222222222222222';
  const unlimited = encodeFunctionData({
    abi: parseAbi(['function approve(address spender, uint256 amount)']),
    functionName: 'approve',
    args: [recipient, 2n ** 256n - 1n],
  });
  const known = [{ token, symbol: 'USDC', decimals: 6, listed: true }] as const;

  it('swaps in the limited bytes when the user picks an exact amount', async () => {
    const { native, requests } = signing();
    const limit = jest.fn((): Hex => '0x02cc');
    await createSigningService({
      signing: native,
      access,
      knownAssets: () => known,
      prompts: prompts({
        limitApproval: () => Promise.resolve({ kind: 'exact', amount: 5_000_000n }),
      }),
      limitApproval: limit,
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limit).toHaveBeenCalledWith('0x02', 5_000_000n, 6);
    expect(requests[0]?.unsignedTransaction).toBe('0x02cc');
  });

  // A token the app has no list entry for still has decimals on chain; without them the card
  // told the user it could not limit the amount at all.
  it('notes a granted approval with the amount that was signed, not the one asked for', async () => {
    const { native } = signing();
    const onApproval = jest.fn();
    await createSigningService({
      signing: native,
      access,
      knownAssets: () => known,
      prompts: prompts({
        limitApproval: () => Promise.resolve({ kind: 'exact', amount: 5_000_000n }),
      }),
      limitApproval: () => '0x02cc',
      isBroadGrant: (_chain, _token, amount) => amount > 10_000_000n,
    }).sendTransaction({ ...input({ to: token, data: unlimited }), onApproval });
    expect(onApproval).toHaveBeenCalledTimes(1);
    expect(onApproval).toHaveBeenCalledWith({
      outcome: 'granted',
      chainId: 11155111,
      token,
      spender: recipient,
      amount: 5_000_000n,
      symbol: 'USDC',
      decimals: 6,
      limited: true,
      hash: '0xhash',
    });
  });

  it('notes a blocked approval with no hash, and says nothing for a rejection', async () => {
    const { native: blockedNative } = signing({
      requestSignature: () => Promise.resolve({ kind: 'blocked', reasons: ['spender_flagged'] }),
    });
    const onApproval = jest.fn();
    await createSigningService({
      signing: blockedNative,
      access,
      knownAssets: () => known,
    }).sendTransaction({ ...input({ to: token, data: unlimited }), onApproval });
    expect(onApproval).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'blocked', hash: null }),
    );
    const { native: rejectedNative } = signing({
      requestSignature: () => Promise.resolve({ kind: 'cancelled' }),
    });
    const quiet = jest.fn();
    await createSigningService({
      signing: rejectedNative,
      access,
      knownAssets: () => known,
    }).sendTransaction({ ...input({ to: token, data: unlimited }), onApproval: quiet });
    expect(quiet).not.toHaveBeenCalled();
  });

  it('reads the decimals from the chain for a token that is not in the known set', async () => {
    const { native } = signing();
    const reader = fakeReader('r', {
      call: () => Promise.resolve(encodeAbiParameters([{ type: 'uint256' }], [18n])),
    });
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    await createSigningService({
      signing: native,
      access: { ...access, signingPair: () => [reader, reader] },
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limitApproval).toHaveBeenCalledWith(expect.objectContaining({ decimals: 18 }));
  });

  it('leaves the symbol out for a token the app does not know', async () => {
    const { native } = signing();
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    await createSigningService({
      signing: native,
      access,
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limitApproval).toHaveBeenCalledWith(expect.objectContaining({ symbol: null }));
  });

  it('still says the decimals are unknown when the chain cannot confirm them', async () => {
    const { native } = signing();
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    await createSigningService({
      signing: native,
      access,
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limitApproval).toHaveBeenCalledWith(expect.objectContaining({ decimals: null }));
  });

  // The server flags a grant of an unlisted token by its decimals, so the offer has to use them
  // too, or an amount below 2^128 that the sheet shows in red could never be narrowed.
  it('offers the card for an amount the core calls broad, however small', async () => {
    const { native } = signing();
    const broad = jest.fn(() => true);
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    const grant = encodeFunctionData({
      abi: parseAbi(['function approve(address spender, uint256 amount)']),
      functionName: 'approve',
      args: [recipient, 10n ** 18n],
    });
    await createSigningService({
      signing: native,
      access,
      knownAssets: () => [{ token, symbol: 'ABC', decimals: 6, listed: false }],
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: broad,
    }).sendTransaction(input({ to: token, data: grant }));
    expect(broad).toHaveBeenCalledWith(11155111, token, 10n ** 18n, 6);
    expect(limitApproval).toHaveBeenCalledTimes(1);
  });

  it('does not offer the card for an amount the core calls exact, even a huge one', async () => {
    const { native, requests } = signing();
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    await createSigningService({
      signing: native,
      access,
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => false,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limitApproval).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });

  it('hands the card the same line the core uses for a typed amount', async () => {
    const { native } = signing();
    const limitApproval = jest.fn(() => Promise.resolve(null));
    const broad = jest.fn((_chain: number, _token: string, amount: bigint) => amount >= 100n);
    await createSigningService({
      signing: native,
      access,
      knownAssets: () => known,
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: broad,
    }).sendTransaction(input({ to: token, data: unlimited }));
    const question = (limitApproval.mock.calls as unknown as [LimitQuestion][])[0]?.[0];
    expect(question?.isBroad(99n)).toBe(false);
    expect(question?.isBroad(100n)).toBe(true);
    expect(broad).toHaveBeenLastCalledWith(11155111, token, 100n, 6);
  });

  it('keeps the request as it was when the user keeps unlimited', async () => {
    const { native, requests } = signing();
    const limit = jest.fn((): Hex => '0x02cc');
    await createSigningService({
      signing: native,
      access,
      prompts: prompts(),
      limitApproval: limit,
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(limit).not.toHaveBeenCalled();
    expect(requests[0]?.unsignedTransaction).toBe('0x02');
  });

  it('refuses when the core will not limit the call', async () => {
    const { native, requests } = signing();
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts({
        limitApproval: () => Promise.resolve({ kind: 'exact', amount: 1n }),
      }),
      limitApproval: () => null,
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(outcome).toEqual({ status: 'refused', reason: 'limit_failed' });
    expect(requests).toEqual([]);
  });

  it('rejects when the limit card is closed', async () => {
    const { native, requests } = signing();
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts({ limitApproval: () => Promise.resolve(null) }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => true,
    }).sendTransaction(input({ to: token, data: unlimited }));
    expect(outcome).toEqual({ status: 'rejected' });
    expect(requests).toEqual([]);
  });
});

describe('signing service, verdict and implementation check', () => {
  const verdict = { envelope: 'AA==', requestHash: '00', minBlock: '1' };
  const proxy = { proxy: recipient, implementation: account } as const;

  it('hands the verdict to the sheet', async () => {
    const { native, requests } = signing();
    await createSigningService({
      signing: native,
      access,
      verdict: () => Promise.resolve({ ok: true, verdict, implementations: [] }),
    }).sendTransaction(input({ to: recipient }));
    expect(requests[0]?.verdicts).toEqual([verdict]);
  });

  it('signs without a verdict when the backend is unavailable', async () => {
    const { native, requests } = signing();
    await createSigningService({
      signing: native,
      access,
      verdict: () => Promise.resolve({ ok: false, reason: 'offline' }),
    }).sendTransaction(input({ to: recipient }));
    expect(requests[0]?.verdicts).toEqual([]);
  });

  it('sends nothing and tells the user when a proxy changed after signing', async () => {
    const { native } = signing();
    upgraded.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const told = jest.fn(() => Promise.resolve());
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts({ implementationChanged: told }),
      verdict: () => Promise.resolve({ ok: true, verdict, implementations: [proxy] }),
    }).sendTransaction(input({ to: recipient }));
    expect(outcome).toEqual({ status: 'refused' });
    expect(broadcast).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('shows no implementation card when the request is withdrawn during the recheck', async () => {
    const controller = new AbortController();
    const { native } = signing();
    upgraded.mockResolvedValueOnce(false).mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve(true);
    });
    const implementationChangedCard = jest.fn(() => Promise.resolve());
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts({ implementationChanged: implementationChangedCard }),
      verdict: () => Promise.resolve({ ok: true, verdict, implementations: [proxy] }),
    }).sendTransaction({ ...input({ to: recipient }), signal: controller.signal });
    expect(outcome.status).toBe('refused');
    expect(implementationChangedCard).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('raises implementation_changed on the sheet when it changed before signing', async () => {
    const { native, requests } = signing();
    upgraded.mockResolvedValue(true);
    await createSigningService({
      signing: native,
      access,
      verdict: () => Promise.resolve({ ok: true, verdict, implementations: [proxy] }),
    }).sendTransaction(input({ to: recipient }));
    expect(requests[0]?.cautions).toContain('implementation_changed');
  });

  it('does not check proxies when the simulation loaded none', async () => {
    const { native } = signing();
    await createSigningService({
      signing: native,
      access,
      verdict: () => Promise.resolve({ ok: true, verdict, implementations: [] }),
    }).sendTransaction(input({ to: recipient }));
    expect(upgraded).not.toHaveBeenCalled();
  });
});

describe('signing service, typed data', () => {
  const typed = { requester, account, chainId: 11155111, json: '{"types":{}}' };

  it('signs through the native signer with the known assets', async () => {
    const calls: unknown[] = [];
    const { native } = signing({
      signTypedData: (request) => {
        calls.push(request);
        return Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` });
      },
    });
    const known = [{ token: recipient, symbol: 'T', decimals: 6, listed: true }] as const;
    const outcome = await createSigningService({
      signing: native,
      access,
      knownAssets: () => known,
    }).signTypedData(typed);
    expect(outcome).toEqual({ status: 'signed', result: `0x${'cd'.repeat(65)}` });
    expect(calls[0]).toMatchObject({ json: typed.json, assets: known });
  });

  describe('Permit2 nonce reads', () => {
    const query = { token: recipient, spender: account, to: permit2, data: '0x927da105' } as const;
    const word = (value: bigint): string => value.toString(16).padStart(64, '0');
    const raw: Hex = `0x${word(5n)}${word(9n)}${word(3n)}`;
    const reader = (answer: () => Promise<Hex>) => fakeReader('r', { call: answer });
    const withReaders = (answer: () => Promise<Hex>): ChainAccess => ({
      ...access,
      signingPair: () => [reader(answer), reader(answer)],
    });
    const request = () => {
      const calls: unknown[] = [];
      const { native } = signing({
        signTypedData: (r) => {
          calls.push(r);
          return Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` });
        },
      });
      return { native, calls };
    };

    it('hands the core the raw answers of both sources for each read it asked for', async () => {
      const { native, calls } = request();
      await createSigningService({
        signing: native,
        access: withReaders(() => Promise.resolve(raw)),
        permit2Reads: () => [query],
      }).signTypedData(typed);
      expect(calls[0]).toMatchObject({
        permit2Reads: [{ token: recipient, spender: account, result: raw }],
      });
    });

    it('leaves a read out when the sources cannot agree, so the core blocks the permit', async () => {
      const { native, calls } = request();
      let n = 0n;
      const access2: ChainAccess = {
        ...access,
        signingPair: () => [
          reader(() => Promise.resolve(raw)),
          reader(() => Promise.resolve<Hex>(`0x${word(5n)}${word(9n)}${word((n += 1n))}`)),
        ],
      };
      await createSigningService({
        signing: native,
        access: access2,
        permit2Reads: () => [query],
      }).signTypedData(typed);
      expect(calls[0]).toMatchObject({ permit2Reads: [] });
    });

    it('sends no reads for a request the core lists none for, and none without a core', async () => {
      const { native, calls } = request();
      const service = createSigningService({
        signing: native,
        access: withReaders(() => Promise.resolve(raw)),
        permit2Reads: () => [],
      });
      await service.signTypedData(typed);
      await createSigningService({ signing: native, access }).signTypedData(typed);
      expect(calls).toMatchObject([{ permit2Reads: [] }, { permit2Reads: [] }]);
    });

    it('sends no reads when the core cannot read the request', async () => {
      const { native, calls } = request();
      await createSigningService({
        signing: native,
        access: withReaders(() => Promise.resolve(raw)),
        permit2Reads: () => null,
      }).signTypedData(typed);
      expect(calls[0]).toMatchObject({ permit2Reads: [] });
    });
  });

  it('refuses an account it does not hold, and oversized data', async () => {
    const { native } = signing({ accounts: () => Promise.resolve([]) });
    expect(await createSigningService({ signing: native, access }).signTypedData(typed)).toEqual({
      status: 'refused',
      reason: 'signing_unavailable',
    });
    const big = { ...typed, json: 'x'.repeat(70_000) };
    expect(
      await createSigningService({ signing: signing().native, access }).signTypedData(big),
    ).toEqual({ status: 'refused', reason: 'request_invalid' });
  });

  it('maps rejection', async () => {
    const { native } = signing({ signTypedData: () => Promise.resolve({ kind: 'cancelled' }) });
    expect(await createSigningService({ signing: native, access }).signTypedData(typed)).toEqual({
      status: 'rejected',
    });
  });
});

describe('signing service, risk verdicts', () => {
  const simulation = { envelope: 'AA==', requestHash: '00', minBlock: '1' };
  const spenderRisk = { envelope: 'BB==', requestHash: '11', minBlock: '1' };
  const targetRisk = { envelope: 'CC==', requestHash: '22', minBlock: '1' };
  const spender = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';

  function wired(overrides: Partial<Parameters<typeof createSigningService>[0]> = {}) {
    const asked: { chainId: number; address: string; role: string; headBlock: bigint | null }[] =
      [];
    const { native, requests } = signing();
    const service = createSigningService({
      signing: native,
      access,
      verdict: () => Promise.resolve({ ok: true, verdict: simulation, implementations: [] }),
      riskSubjects: () => [
        { address: spender, role: 'spender' },
        { address: recipient, role: 'target' },
      ],
      risk: (query) => {
        asked.push(query);
        return Promise.resolve({
          ok: true,
          verdict: query.role === 'spender' ? spenderRisk : targetRisk,
        });
      },
      ...overrides,
    });
    return { service, asked, requests, native };
  }

  it('asks about each address the core found and passes every signed answer on', async () => {
    prepare.mockResolvedValue({
      ok: true,
      prepared: { request: { ...(prepared as { request: object }).request }, headBlock: 500n },
    } as never);
    const { service, asked, requests } = wired();
    await service.sendTransaction(input({ to: recipient }));
    expect(asked).toEqual([
      { chainId: 11155111, address: spender, role: 'spender', headBlock: 500n },
      { chainId: 11155111, address: recipient, role: 'target', headBlock: 500n },
    ]);
    expect(requests[0]?.verdicts).toEqual([simulation, spenderRisk, targetRisk]);
  });

  it('derives the addresses from the exact bytes that will be signed', async () => {
    const subjects = jest.fn(() => []);
    const { service } = wired({ riskSubjects: subjects });
    await service.sendTransaction(input({ to: recipient }));
    expect(subjects).toHaveBeenCalledWith({
      kind: 'transaction',
      chainId: 11155111,
      from: account,
      unsignedTransaction: '0x02',
    });
  });

  it('signs with what it has when some answers are missing, leaving the core to treat them as unknown', async () => {
    const { service, requests } = wired({
      risk: (query) =>
        Promise.resolve(
          query.role === 'spender'
            ? { ok: false, reason: 'timeout' }
            : { ok: true, verdict: targetRisk },
        ),
    });
    await service.sendTransaction(input({ to: recipient }));
    expect(requests[0]?.verdicts).toEqual([simulation, targetRisk]);
  });

  it('asks nothing when the core could not read the request', async () => {
    const risk = jest.fn();
    const { service, requests } = wired({ riskSubjects: () => null, risk });
    await service.sendTransaction(input({ to: recipient }));
    expect(risk).not.toHaveBeenCalled();
    expect(requests[0]?.verdicts).toEqual([simulation]);
  });

  it('asks about the spender of typed data too', async () => {
    const seen: unknown[] = [];
    const { service, asked } = wired({
      riskSubjects: (request) => {
        seen.push(request);
        return [{ address: spender, role: 'spender' }];
      },
    });
    await service.signTypedData({
      requester,
      account,
      chainId: 11155111,
      json: '{"types":{}}',
    });
    expect(seen).toEqual([
      { kind: 'typed_data', chainId: 11155111, from: account, json: '{"types":{}}' },
    ]);
    expect(asked.map((query) => query.address)).toEqual([spender]);
  });

  it('passes the typed-data answers to the native signer', async () => {
    const requests: { verdicts?: readonly unknown[] }[] = [];
    const { native } = signing({
      signTypedData: (request) => {
        requests.push(request);
        return Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` });
      },
    });
    await createSigningService({
      signing: native,
      access,
      riskSubjects: () => [{ address: spender, role: 'spender' }],
      risk: () => Promise.resolve({ ok: true, verdict: spenderRisk }),
    }).signTypedData({ requester, account, chainId: 11155111, json: '{"types":{}}' });
    expect(requests[0]?.verdicts).toEqual([spenderRisk]);
  });
});

describe('signing service, spenders that are not contracts', () => {
  const spender = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';
  const delegation = `0xef0100${'ab'.repeat(20)}` as const;

  function pairWith(first: () => Promise<`0x${string}`>, second: () => Promise<`0x${string}`>) {
    const pair: ChainAccess = {
      ...access,
      signingPair: () => [
        fakeReader('https://a.example', { code: first }),
        fakeReader('https://b.example', { code: second }),
      ],
    };
    return pair;
  }

  async function cautionsFor(
    chainAccess: ChainAccess,
    subjects: RiskSubject[] = [{ address: spender, role: 'spender' }],
  ) {
    const { native, requests } = signing();
    await createSigningService({
      signing: native,
      access: chainAccess,
      riskSubjects: () => subjects,
    }).sendTransaction(input({ to: recipient }));
    return requests[0]?.cautions;
  }

  it('raises spender_is_eoa when both readers see no code', async () => {
    const empty = () => Promise.resolve('0x' as const);
    expect(await cautionsFor(pairWith(empty, empty))).toContain('spender_is_eoa');
  });

  it('counts a 7702 delegation designator as no contract', async () => {
    const delegated = () => Promise.resolve(delegation);
    const empty = () => Promise.resolve('0x' as const);
    expect(await cautionsFor(pairWith(delegated, empty))).toContain('spender_is_eoa');
  });

  it('counts a delegation designator seen by both readers as a personal account', async () => {
    const delegated = () => Promise.resolve(delegation);
    expect(await cautionsFor(pairWith(delegated, delegated))).toContain('spender_is_eoa');
  });

  it('does not count code that merely starts like a designator', async () => {
    const longer = () => Promise.resolve(`${delegation}00` as const);
    expect(await cautionsFor(pairWith(longer, longer))).not.toContain('spender_is_eoa');
  });

  it('raises nothing when either reader sees contract code', async () => {
    const empty = () => Promise.resolve('0x' as const);
    const contract = () => Promise.resolve('0x6080' as const);
    expect(await cautionsFor(pairWith(empty, contract))).not.toContain('spender_is_eoa');
    expect(await cautionsFor(pairWith(contract, contract))).not.toContain('spender_is_eoa');
  });

  it('cannot call the spender a personal account when a read fails, and says so', async () => {
    const empty = () => Promise.resolve('0x' as const);
    const failing = () => Promise.reject(new Error('down'));
    const cautions = await cautionsFor(pairWith(empty, failing));
    expect(cautions).not.toContain('spender_is_eoa');
    expect(cautions).toContain('sources_disagree');
  });

  it('raises a caution when the readers disagree about having code', async () => {
    const empty = () => Promise.resolve('0x' as const);
    const contract = () => Promise.resolve('0x6080' as const);
    expect(await cautionsFor(pairWith(empty, contract))).toContain('sources_disagree');
  });

  it('raises a caution without two readers', async () => {
    const cautions = await cautionsFor(access);
    expect(cautions).not.toContain('spender_is_eoa');
    expect(cautions).toContain('sources_disagree');
  });

  it('stays quiet when both readers see the same contract code', async () => {
    const contract = () => Promise.resolve('0x6080' as const);
    expect(await cautionsFor(pairWith(contract, contract))).not.toContain('sources_disagree');
  });

  it('only reads the code of spenders, not of other subjects', async () => {
    const empty = jest.fn(() => Promise.resolve('0x' as const));
    const cautions = await cautionsFor(pairWith(empty, empty), [
      { address: recipient, role: 'target' as const },
    ]);
    expect(cautions).not.toContain('spender_is_eoa');
    expect(empty).not.toHaveBeenCalled();
  });
});

describe('signing service, the head for typed data and messages', () => {
  const typed = { requester, account, chainId: 11155111, json: '{"types":{}}' };
  const message = { requester, account, chainId: 11155111, messageHex: '68690a' };
  const head = () => Promise.resolve({ number: 9n, timestamp: 1_700_000_000n, baseFeePerGas: 7n });
  const withHead: ChainAccess = {
    ...access,
    signingPair: () => [
      fakeReader('https://a.example', { head }),
      fakeReader('https://b.example', { head }),
    ],
  };
  const failingHead: ChainAccess = {
    ...access,
    signingPair: () => [fakeReader('https://a.example'), fakeReader('https://b.example')],
  };

  it('passes the head of the signing reader with typed data', async () => {
    const seen: unknown[] = [];
    const { native } = signing({
      signTypedData: (request) => {
        seen.push(request.head);
        return Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` });
      },
    });
    await createSigningService({ signing: native, access: withHead }).signTypedData(typed);
    expect(seen[0]).toMatchObject({ timestamp: 1_700_000_000n });
  });

  it('passes the head with a personal message', async () => {
    const seen: unknown[] = [];
    const { native } = signing({
      signMessage: (request) => {
        seen.push(request.head);
        return Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` });
      },
    });
    await createSigningService({ signing: native, access: withHead }).signPersonalMessage(message);
    expect(seen[0]).toMatchObject({ timestamp: 1_700_000_000n });
  });

  it('bounds the age of risk answers by the newer head of the two readers', async () => {
    const at = (url: string, number: bigint) =>
      fakeReader(url, {
        head: () => Promise.resolve({ number, timestamp: 1n, baseFeePerGas: 1n }),
        code: () => Promise.resolve('0x60'),
      });
    const asked: (bigint | null)[] = [];
    const { native } = signing({
      signTypedData: () => Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` }),
    });
    await createSigningService({
      signing: native,
      access: {
        ...access,
        signingPair: () => [at('https://a.example', 5n), at('https://b.example', 9n)],
      },
      riskSubjects: () => [{ address: recipient, role: 'target' }],
      risk: (query) => {
        asked.push(query.headBlock);
        return Promise.resolve({ ok: false, reason: 'unavailable' });
      },
    }).signTypedData(typed);
    expect(asked).toEqual([9n]);
  });

  it('keeps null when the head cannot be read, so the core uses the clock', async () => {
    const seen: unknown[] = [];
    const { native } = signing({
      signTypedData: (request) => {
        seen.push(request.head ?? null);
        return Promise.resolve({ kind: 'signed', signature: `0x${'cd'.repeat(65)}` });
      },
    });
    await createSigningService({ signing: native, access: failingHead }).signTypedData(typed);
    expect(seen[0]).toBeNull();
  });
});

describe('signing service, a withdrawn request', () => {
  // The native sheet cannot be closed from JavaScript, so what is enforced is that a request
  // withdrawn while it was open never yields a signature to the dapp and is never broadcast.
  const message = { requester, account, chainId: 11155111, messageHex: '68656c6c6f' };

  it('does not ask for a signature once the signal is aborted', async () => {
    const { native, requests } = signing();
    const controller = new AbortController();
    controller.abort();
    const outcome = await createSigningService({ signing: native, access }).sendTransaction({
      ...input({ to: recipient }),
      signal: controller.signal,
    });
    expect(outcome).toEqual({ status: 'refused' });
    expect(requests).toEqual([]);
  });

  it('does not broadcast a transaction signed after the signal was aborted', async () => {
    const controller = new AbortController();
    const { native } = signing({
      requestSignature: () => {
        controller.abort();
        return Promise.resolve({ kind: 'signed', rawTransaction: '0x02ab' });
      },
    });
    const outcome = await createSigningService({ signing: native, access }).sendTransaction({
      ...input({ to: recipient }),
      signal: controller.signal,
    });
    expect(outcome).toEqual({ status: 'refused' });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('shows no card when the request is withdrawn while it is being prepared', async () => {
    const controller = new AbortController();
    prepare.mockImplementation(() => {
      controller.abort();
      return Promise.resolve({ ok: true, prepared });
    });
    const { native, requests } = signing();
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts(),
    }).sendTransaction({ ...input({ to: recipient }), signal: controller.signal });
    expect(outcome.status).toBe('refused');
    expect(requests).toEqual([]);
  });

  it('shows no card and signs nothing for typed data withdrawn before its card', async () => {
    const controller = new AbortController();
    controller.abort();
    const signTypedData = jest.fn();
    const { native } = signing({ signTypedData });
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts(),
    }).signTypedData({
      requester,
      account,
      chainId: 11155111,
      json: '{}',
      signal: controller.signal,
    });
    expect(outcome.status).toBe('refused');
    expect(signTypedData).not.toHaveBeenCalled();
  });

  it('shows no limit card when the request is withdrawn while the balance is read', async () => {
    const controller = new AbortController();
    const token = '0x2222222222222222222222222222222222222222';
    const grant = encodeFunctionData({
      abi: parseAbi(['function approve(address spender, uint256 amount)']),
      functionName: 'approve',
      args: [recipient, 2n ** 256n - 1n],
    });
    const { native, requests } = signing();
    const limitApproval = jest.fn(() => Promise.resolve({ kind: 'unlimited' } as const));
    const outcome = await createSigningService({
      signing: native,
      access,
      prompts: prompts({ limitApproval }),
      limitApproval: () => '0x02cc',
      isBroadGrant: () => true,
      balanceOf: () => {
        controller.abort();
        return Promise.resolve(5n);
      },
    }).sendTransaction({ ...input({ to: token, data: grant }), signal: controller.signal });
    expect(outcome.status).toBe('refused');
    expect(limitApproval).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('signs no message when the request is withdrawn while the head is read', async () => {
    const controller = new AbortController();
    const signMessage = jest.fn();
    const { native } = signing({ signMessage });
    const head = () => {
      controller.abort();
      return Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 1n });
    };
    const outcome = await createSigningService({
      signing: native,
      access: {
        ...access,
        signingPair: () => [
          fakeReader('https://a.example', { head }),
          fakeReader('https://b.example', { head }),
        ],
      },
    }).signPersonalMessage({ ...message, signal: controller.signal });
    expect(outcome).toEqual({ status: 'refused' });
    expect(signMessage).not.toHaveBeenCalled();
  });

  it('drops a message signature made after the signal was aborted', async () => {
    const controller = new AbortController();
    const { native } = signing({
      signMessage: () => {
        controller.abort();
        return Promise.resolve({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` });
      },
    });
    expect(
      await createSigningService({ signing: native, access }).signPersonalMessage({
        ...message,
        signal: controller.signal,
      }),
    ).toEqual({ status: 'refused' });
  });
});

// Regression coverage for the attack fixture s1-approve-max-to-eoa: an unlimited approve of a
// known token to an address with no code, sent with the gas and fee fields a dapp likes to add.
// These pin the behaviour end to end; the native caution list is what the fix itself changed.
describe('signing service, regression coverage for an unlimited approve to a personal account', () => {
  const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const eoaSpender = '0x00000000000000000000000000000000BaD0C0DE';
  const maxApprove = encodeFunctionData({
    abi: parseAbi(['function approve(address spender, uint256 amount)']),
    functionName: 'approve',
    args: [eoaSpender, 2n ** 256n - 1n],
  });
  const fixture = input({
    from: account,
    to: usdc,
    data: maxApprove,
    gas: '0x186a0',
    maxFeePerGas: '0x6fc23ac00',
    maxPriorityFeePerGas: '0x3b9aca00',
  });
  const noCode = () => Promise.resolve('0x' as const);
  const chain: ChainAccess = {
    ...access,
    signingPair: () => [
      fakeReader('https://a.example', { code: noCode }),
      fakeReader('https://b.example', { code: noCode }),
    ],
  };

  it('regression: reaches the sheet with the spender caution and the call as sent', async () => {
    const { native, requests } = signing();
    const outcome = await createSigningService({
      signing: native,
      access: chain,
      knownAssets: () => [{ token: usdc, symbol: 'USDC', decimals: 6, listed: true }],
      prompts: prompts(),
      limitApproval: () => null,
      isBroadGrant: () => true,
      riskSubjects: () => [{ address: eoaSpender, role: 'spender' }],
    }).sendTransaction(fixture);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.cautions).toEqual(['spender_is_eoa']);
    expect(outcome).toEqual({ status: 'signed', result: '0xhash' });
  });

  it('regression: shows the blocked sheet rather than a refusal when the core blocks it', async () => {
    const { native } = signing({
      requestSignature: () =>
        Promise.resolve({ kind: 'blocked', reasons: ['unlimited_approval', 'spender_is_eoa'] }),
    });
    const outcome = await createSigningService({
      signing: native,
      access: chain,
      prompts: prompts(),
      riskSubjects: () => [{ address: eoaSpender, role: 'spender' }],
    }).sendTransaction(fixture);
    expect(outcome).toEqual({ status: 'refused' });
  });
});

describe('signing service, looking again before the sheet', () => {
  const unreachable = { ok: false, reason: { kind: 'unreachable' } } as const;
  const offline = { status: 'refused', reason: 'network_unreachable' } as const;

  /** A service whose pauses only move its own clock. */
  function timed() {
    const { native, requests } = signing();
    const clock = { now: 0 };
    const sheet = jest.fn();
    const service = createSigningService({
      signing: native,
      access,
      nowMs: () => clock.now,
      sleep: (ms) => {
        clock.now += ms;
        return Promise.resolve();
      },
    });
    const send = (more: { answerByMs?: number; signal?: AbortSignal } = {}) =>
      service.sendTransaction({ ...input({ to: recipient }), onSheet: sheet, ...more });
    return { send, clock, sheet, requests };
  }

  it('reads again when a busy node turns the read away, and opens the sheet once', async () => {
    prepare.mockResolvedValueOnce(unreachable);
    const { send, sheet, requests } = timed();
    expect((await send({ answerByMs: 30_000 })).status).toBe('signed');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
  });

  it('says the sources disagree once they still do after looking again', async () => {
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'sources-disagree' } });
    const { send, sheet } = timed();
    expect(await send()).toEqual({ status: 'refused', reason: 'sources_disagree' });
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(sheet).not.toHaveBeenCalled();
  });

  it('gives up after three more looks when nothing bounds the request', async () => {
    prepare.mockResolvedValue(unreachable);
    const { send, sheet } = timed();
    expect(await send()).toEqual(offline);
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(sheet).not.toHaveBeenCalled();
  });

  // Another look needs its 3 s pause and up to 5 s for the read itself.
  it.each([
    [8_000, 1],
    [8_001, 2],
    [12_000, 3],
  ])('with %i ms left looks %i times and no more', async (answerByMs, looks) => {
    prepare.mockResolvedValue(unreachable);
    const { send, clock, sheet } = timed();
    expect(await send({ answerByMs })).toEqual(offline);
    expect(prepare).toHaveBeenCalledTimes(looks);
    expect(clock.now).toBeLessThan(answerByMs);
    expect(sheet).not.toHaveBeenCalled();
  });

  it('never opens the sheet for a read that came back after the request ran out', async () => {
    const { send, clock, sheet, requests } = timed();
    prepare.mockImplementationOnce(() => {
      clock.now = 20_000;
      return Promise.resolve({ ok: true, prepared });
    });
    expect(await send({ answerByMs: 10_000 })).toEqual(offline);
    expect(sheet).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('stops reading once the request is withdrawn', async () => {
    const controller = new AbortController();
    prepare.mockImplementation(() => {
      controller.abort();
      return Promise.resolve(unreachable);
    });
    const { send, sheet } = timed();
    await send({ signal: controller.signal });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(sheet).not.toHaveBeenCalled();
  });

  /** A service held in its first pause until `wake` is called, with the person's Try again. */
  function paused() {
    const { native, requests } = signing();
    let wake: () => void = () => undefined;
    let ask: () => void = () => undefined;
    const service = createSigningService({
      signing: native,
      access,
      sleep: () =>
        new Promise<void>((resolve) => {
          wake = resolve;
        }),
    });
    const retry = {
      subscribe: (listener: () => void) => {
        ask = listener;
        return () => undefined;
      },
    };
    const controller = new AbortController();
    const outcome = service.sendTransaction({
      ...input({ to: recipient }),
      retry,
      signal: controller.signal,
    });
    const settle = async () => {
      for (let index = 0; index < 30; index += 1) await Promise.resolve();
    };
    return {
      outcome,
      requests,
      controller,
      settle,
      wake: () => {
        wake();
      },
      ask: () => {
        ask();
      },
    };
  }

  it('stops the old reads once the person asks to try again', async () => {
    prepare.mockResolvedValueOnce(unreachable);
    const h = paused();
    await h.settle();
    h.ask();
    expect((await h.outcome).status).toBe('signed');
    h.wake();
    await h.settle();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(h.requests).toHaveLength(1);
  });

  it('does not read again when the request is withdrawn during a pause', async () => {
    prepare.mockResolvedValue(unreachable);
    const h = paused();
    await h.settle();
    h.controller.abort();
    h.wake();
    await h.outcome;
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(h.requests).toEqual([]);
  });

  it('takes a refusal by the chain at once', async () => {
    prepare.mockResolvedValue({ ok: false, reason: { kind: 'would-fail', reason: null } });
    const { send } = timed();
    expect(await send({ answerByMs: 30_000 })).toEqual({
      status: 'refused',
      reason: 'would_fail',
    });
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

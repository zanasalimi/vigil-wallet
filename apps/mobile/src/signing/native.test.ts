import { privateKeyToAccount } from 'viem/accounts';
import { parseTransaction, type Hex } from 'viem';

import type { SignContextInput, SignRequestInput, SignResult } from '../../modules/signer';
import { buildUnsignedTransaction } from '../send/transaction';
import { createNativeSigning, type NativeSigningDeps } from './native';
import type { TransactionRequest } from './signer';

const key = privateKeyToAccount(`0x${'11'.repeat(32)}`);
const recipient = '0x1111111111111111111111111111111111111111';

const unsigned = buildUnsignedTransaction({
  chainId: 11155111,
  nonce: 3,
  call: { to: recipient, value: 10n ** 17n, data: '0x' },
  gas: 21000n,
  fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
});

async function signedHex(source: Hex = unsigned): Promise<string> {
  const raw = await key.signTransaction(parseTransaction(source));
  return raw.slice(2);
}

const request: TransactionRequest = {
  signer: { kind: 'derived', index: 0 },
  chainId: 11155111,
  unsignedTransaction: unsigned,
  assets: [
    {
      token: '0x2222222222222222222222222222222222222222',
      symbol: 'USDC',
      decimals: 6,
      listed: true,
    },
  ],
  head: { baseFeePerGas: 15n, gasLimit: 30_000_000n, timestamp: 1_700_000_000n },
  l1FeeEstimate: 123n,
  cautions: ['recipient_is_contract', 'sources_disagree'],
};

interface Captured {
  request: SignRequestInput;
  verdicts: unknown[];
  context: SignContextInput;
}

function deps(results: SignResult[], overrides: Partial<NativeSigningDeps> = {}) {
  const captured: Captured[] = [];
  const queue = [...results];
  const native: NativeSigningDeps = {
    address: () => Promise.resolve(key.address),
    isUnlocked: () => true,
    sign: (input, verdicts, context) => {
      captured.push({ request: input, verdicts, context });
      return Promise.resolve(queue.shift() ?? { status: 'error' });
    },
    ...overrides,
  };
  return { native, captured };
}

describe('native signing', () => {
  it('lists the derived account the native signer reports', async () => {
    const { native } = deps([]);
    expect(await createNativeSigning(native).accounts()).toEqual([
      { signer: { kind: 'derived', index: 0 }, address: key.address },
    ]);
  });

  it('lists no account when the signer is unavailable', async () => {
    const { native } = deps([], { address: () => Promise.reject(new Error('locked')) });
    expect(await createNativeSigning(native).accounts()).toEqual([]);
  });

  it('passes only bytes and context, as the native contract names them', async () => {
    const { native, captured } = deps([{ status: 'signed', signature: await signedHex() }]);
    await createNativeSigning(native).requestSignature(request);
    expect(captured).toEqual([
      {
        request: {
          kind: 'transaction',
          signer: { kind: 'derived', index: 0 },
          chainId: '11155111',
          payload: unsigned.slice(2),
        },
        verdicts: [],
        context: {
          requester: { kind: 'wallet' },
          clientCautions: ['recipient_is_contract', 'sources_disagree'],
          assets: [
            {
              token: '0x2222222222222222222222222222222222222222',
              symbol: 'USDC',
              decimals: 6,
              listed: true,
            },
          ],
          head: { baseFeePerGas: '15', gasLimit: '30000000', timestamp: '1700000000' },
          l1FeeEstimate: '123',
        },
      },
    ]);
  });

  it('names the dapp when one asked', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature({
      ...request,
      requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
    });
    expect(captured[0]?.context.requester).toEqual({
      kind: 'dapp',
      domain: 'app.example.org',
      verified: true,
    });
  });

  it('sends null for a missing head and layer-one fee', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature({
      ...request,
      head: null,
      l1FeeEstimate: null,
    });
    expect(captured[0]?.context.head).toBeNull();
    expect(captured[0]?.context.l1FeeEstimate).toBeNull();
  });

  it('returns the signed transaction with a 0x prefix', async () => {
    const hex = await signedHex();
    const { native } = deps([{ status: 'signed', signature: hex }]);
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({
      kind: 'signed',
      rawTransaction: `0x${hex}`,
    });
  });

  it('refuses a signed transaction that is not the one that was shown', async () => {
    const other = buildUnsignedTransaction({
      chainId: 11155111,
      nonce: 3,
      call: { to: '0x3333333333333333333333333333333333333333', value: 10n ** 17n, data: '0x' },
      gas: 21000n,
      fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
    });
    const { native } = deps([{ status: 'signed', signature: await signedHex(other) }]);
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({
      kind: 'unavailable',
    });
  });

  it('refuses output that is not a transaction', async () => {
    const { native } = deps([{ status: 'signed', signature: 'zz' }]);
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({
      kind: 'unavailable',
    });
  });

  it('refuses an unsigned transaction handed back as signed', async () => {
    const { native } = deps([{ status: 'signed', signature: unsigned.slice(2) }]);
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({
      kind: 'unavailable',
    });
  });

  it('maps rejection, blocking and failure', async () => {
    const signing = (result: SignResult) =>
      createNativeSigning(deps([result]).native).requestSignature(request);
    expect(await signing({ status: 'rejected' })).toEqual({ kind: 'cancelled' });
    expect(await signing({ status: 'blocked', reasons: ['phishing_domain'] })).toEqual({
      kind: 'blocked',
      reasons: ['phishing_domain'],
    });
    expect(await signing({ status: 'error' })).toEqual({ kind: 'unavailable' });
  });

  it('asks again once when the confirmation went stale, then gives up', async () => {
    const hex = await signedHex();
    const again = deps([{ status: 'stale' }, { status: 'signed', signature: hex }]);
    expect((await createNativeSigning(again.native).requestSignature(request)).kind).toBe('signed');
    expect(again.captured).toHaveLength(2);

    const giveUp = deps([{ status: 'stale' }, { status: 'stale' }]);
    expect(await createNativeSigning(giveUp.native).requestSignature(request)).toEqual({
      kind: 'unavailable',
    });
    expect(giveUp.captured).toHaveLength(2);
  });

  it('reports locked when the call fails while the wallet is closed', async () => {
    const { native } = deps([], {
      isUnlocked: () => false,
      sign: () => Promise.reject(new Error('Locked')),
    });
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({ kind: 'locked' });
  });

  it('reports unavailable when the call fails while the wallet is open', async () => {
    const { native } = deps([], { sign: () => Promise.reject(new Error('boom')) });
    expect(await createNativeSigning(native).requestSignature(request)).toEqual({
      kind: 'unavailable',
    });
  });

  describe('personal messages', () => {
    const message = {
      signer: { kind: 'derived', index: 0 } as const,
      chainId: 11155111,
      messageHex: '68656c6c6f',
      requester: { kind: 'dapp', domain: 'app.example.org', verified: true } as const,
    };

    it('passes the message bytes and returns a 0x signature', async () => {
      const { native, captured } = deps([{ status: 'signed', signature: 'ab'.repeat(65) }]);
      const outcome = await createNativeSigning(native).signMessage(message);
      expect(outcome).toEqual({ kind: 'signed', signature: `0x${'ab'.repeat(65)}` });
      expect(captured[0]?.request).toEqual({
        kind: 'personal_message',
        signer: { kind: 'derived', index: 0 },
        chainId: '11155111',
        payload: '68656c6c6f',
      });
      expect(captured[0]?.context.assets).toEqual([]);
    });

    it('passes the head it was given, and null otherwise', async () => {
      const { native, captured } = deps([
        { status: 'signed', signature: 'ab'.repeat(65) },
        { status: 'signed', signature: 'ab'.repeat(65) },
      ]);
      const signing = createNativeSigning(native);
      await signing.signMessage({
        ...message,
        head: { baseFeePerGas: 15n, gasLimit: 30_000_000n, timestamp: 1_700_000_000n },
      });
      await signing.signMessage(message);
      expect(captured[0]?.context.head).toEqual({
        baseFeePerGas: '15',
        gasLimit: '30000000',
        timestamp: '1700000000',
      });
      expect(captured[1]?.context.head).toBeNull();
    });

    it('refuses a signature of the wrong length', async () => {
      const { native } = deps([{ status: 'signed', signature: 'ab' }]);
      expect(await createNativeSigning(native).signMessage(message)).toEqual({
        kind: 'unavailable',
      });
    });

    it('maps rejection and blocking', async () => {
      expect(
        await createNativeSigning(deps([{ status: 'rejected' }]).native).signMessage(message),
      ).toEqual({ kind: 'cancelled' });
      expect(
        await createNativeSigning(
          deps([{ status: 'blocked', reasons: ['eth_sign_unsupported'] }]).native,
        ).signMessage(message),
      ).toEqual({ kind: 'blocked', reasons: ['eth_sign_unsupported'] });
    });
  });

  it('forwards the simulation verdicts the caller holds', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature({
      ...request,
      verdicts: [{ envelope: 'AAE=', requestHash: 'ab', minBlock: '36' }],
    });
    expect(captured[0]?.verdicts).toEqual([
      { envelope: 'AAE=', requestHash: 'ab', minBlock: '36' },
    ]);
  });

  it('passes what the user said they meant, and the cautions the app raised', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature({
      ...request,
      intent: { kind: 'not_sure' },
      cautions: ['intent_changed'],
    });
    expect(captured[0]?.context.intent).toEqual({ kind: 'not_sure' });
    expect(captured[0]?.context.clientCautions).toEqual(['intent_changed']);
  });

  it('leaves the intent out for a wallet-built request', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature(request);
    expect(captured[0]?.context).not.toHaveProperty('intent');
  });
});

describe('native typed data', () => {
  const json =
    '{"types":{"EIP712Domain":[]},"primaryType":"EIP712Domain","domain":{},"message":{}}';
  const typed = {
    signer: { kind: 'derived', index: 0 },
    chainId: 11155111,
    json,
    requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
    assets: [
      {
        token: '0x2222222222222222222222222222222222222222',
        symbol: 'USDC',
        decimals: 6,
        listed: true,
      },
    ],
  } as const;

  it('hands over the exact JSON bytes and the asset list, with no head or fee', async () => {
    const { native, captured } = deps([{ status: 'signed', signature: 'ab'.repeat(65) }]);
    await createNativeSigning(native).signTypedData(typed);
    expect(captured[0]?.request).toEqual({
      kind: 'typed_data',
      signer: { kind: 'derived', index: 0 },
      chainId: '11155111',
      payload: Buffer.from(json, 'utf8').toString('hex'),
    });
    expect(captured[0]?.context).toMatchObject({
      requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
      assets: [{ symbol: 'USDC', decimals: 6, listed: true }],
      head: null,
      l1FeeEstimate: null,
    });
  });

  it('passes the head it was given', async () => {
    const { native, captured } = deps([{ status: 'signed', signature: 'ab'.repeat(65) }]);
    await createNativeSigning(native).signTypedData({
      ...typed,
      head: { baseFeePerGas: 15n, gasLimit: 30_000_000n, timestamp: 1_700_000_000n },
    });
    expect(captured[0]?.context.head).toEqual({
      baseFeePerGas: '15',
      gasLimit: '30000000',
      timestamp: '1700000000',
    });
  });

  it('returns a 65-byte signature with a 0x prefix', async () => {
    const { native } = deps([{ status: 'signed', signature: 'ab'.repeat(65) }]);
    expect(await createNativeSigning(native).signTypedData(typed)).toEqual({
      kind: 'signed',
      signature: `0x${'ab'.repeat(65)}`,
    });
  });

  it('refuses a signature of the wrong length', async () => {
    const { native } = deps([{ status: 'signed', signature: 'ab'.repeat(64) }]);
    expect(await createNativeSigning(native).signTypedData(typed)).toEqual({ kind: 'unavailable' });
  });

  it('maps rejection and blocking', async () => {
    const { native } = deps([
      { status: 'rejected' },
      { status: 'blocked', reasons: ['order_no_payment'] },
    ]);
    const signing = createNativeSigning(native);
    expect(await signing.signTypedData(typed)).toEqual({ kind: 'cancelled' });
    expect(await signing.signTypedData(typed)).toEqual({
      kind: 'blocked',
      reasons: ['order_no_payment'],
    });
  });
});

import { privateKeyToAccount } from 'viem/accounts';
import { mainWallets, signerAccount, walletIdOf } from '../../test/fakes/wallets';
import { getAddress, parseTransaction, type Hex } from 'viem';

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
  walletId: walletIdOf(0),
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
    wallets: () => Promise.resolve(mainWallets(key.address)),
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
    expect(await createNativeSigning(native).accounts()).toEqual([signerAccount(0, key.address)]);
  });

  it('lists no account when the signer is unavailable', async () => {
    const { native } = deps([], { wallets: () => Promise.reject(new Error('locked')) });
    expect(await createNativeSigning(native).accounts()).toEqual([]);
  });

  it('reports a signer that cannot be read as an error, not as an empty list', async () => {
    const failing = deps([], { wallets: () => Promise.reject(new Error('native')) });
    await expect(createNativeSigning(failing.native).signers()).rejects.toThrow();
    const locked = deps([], { wallets: () => Promise.resolve({ status: 'locked' }) });
    await expect(createNativeSigning(locked.native).signers()).rejects.toThrow();
  });

  it('lists the signing wallets through signers() when the signer is readable', async () => {
    const { native } = deps([]);
    expect(await createNativeSigning(native).signers()).toEqual([signerAccount(0, key.address)]);
  });

  it('passes only bytes and context, as the native contract names them', async () => {
    const { native, captured } = deps([{ status: 'signed', signature: await signedHex() }]);
    await createNativeSigning(native).requestSignature(request);
    expect(captured).toEqual([
      {
        request: {
          kind: 'transaction',
          walletId: walletIdOf(0),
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
          permit2Reads: [],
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
      walletId: walletIdOf(0),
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
        walletId: walletIdOf(0),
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

  it('passes the cautions the app raised and never an intent', async () => {
    const { native, captured } = deps([{ status: 'rejected' }]);
    await createNativeSigning(native).requestSignature({
      ...request,
      cautions: ['intent_changed'],
    });
    expect(captured[0]?.context.clientCautions).toEqual(['intent_changed']);
    expect(captured[0]?.context).not.toHaveProperty('intent');
  });
});

describe('native typed data', () => {
  const json =
    '{"types":{"EIP712Domain":[]},"primaryType":"EIP712Domain","domain":{},"message":{}}';
  const typed = {
    walletId: walletIdOf(0),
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
      walletId: walletIdOf(0),
      chainId: '11155111',
      payload: Buffer.from(json, 'utf8').toString('hex'),
    });
    expect(captured[0]?.context).toMatchObject({
      requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
      assets: [{ symbol: 'USDC', decimals: 6, listed: true }],
      head: null,
      l1FeeEstimate: null,
      permit2Reads: [],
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

describe('vault signing', () => {
  const owner = key.address;
  const guardian = '0x3333333333333333333333333333333333333333';
  const safe = '0x4444444444444444444444444444444444444444';
  const safeTx = {
    walletId: walletIdOf(0),
    tx: {
      chainId: 84532,
      safe,
      to: recipient,
      value: 5n,
      data: '0xa9059cbb',
      operation: 'call',
      nonce: 2n,
    },
  } as const;
  const signature = `${'ab'.repeat(64)}1b`;

  it('hands a Safe transaction over as fields, never as a hash', async () => {
    const { native, captured } = deps([{ status: 'signed', signature }]);
    const outcome = await createNativeSigning(native).signSafeTx(safeTx);
    expect(outcome).toEqual({ kind: 'signed', signature: `0x${signature}` });
    expect(captured[0]?.request).toEqual({
      kind: 'safe_tx',
      walletId: walletIdOf(0),
      chainId: '84532',
      safeTx: {
        safe,
        to: recipient,
        value: '5',
        data: 'a9059cbb',
        operation: 'call',
        nonce: '2',
      },
    });
    expect(captured[0]?.context.requester).toEqual({ kind: 'wallet' });
  });

  it('refuses a Safe signature that is not 65 bytes ending in 27 or 28', async () => {
    const { native } = deps([
      { status: 'signed', signature: 'ab'.repeat(64) },
      { status: 'signed', signature: `${'ab'.repeat(64)}00` },
    ]);
    const signing = createNativeSigning(native);
    expect(await signing.signSafeTx(safeTx)).toEqual({ kind: 'unavailable' });
    expect(await signing.signSafeTx(safeTx)).toEqual({ kind: 'unavailable' });
  });

  it('passes a blocked Safe transaction on with its reasons', async () => {
    const { native } = deps([{ status: 'blocked', reasons: ['safe_not_paired'] }]);
    expect(await createNativeSigning(native).signSafeTx(safeTx)).toEqual({
      kind: 'blocked',
      reasons: ['safe_not_paired'],
    });
  });

  const create = {
    walletId: walletIdOf(0),
    chainId: 84532,
    owner,
    guardian,
    cooldownSecs: 172_800,
    salt: `0x${'cd'.repeat(32)}`,
    nonce: 7,
    maxFeePerGas: 30n,
    maxPriorityFeePerGas: 2n,
    gasReserve: 500_000_000_000_000n,
  } as const;
  const createUnsigned = buildUnsignedTransaction({
    chainId: 84532,
    nonce: 7,
    call: { to: safe, value: 500_000_000_000_000n, data: '0x1234' },
    gas: 2_000_000n,
    fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
  });

  it('asks the core to build the creation from parameters and returns the raw transaction', async () => {
    const raw = await signedHex(createUnsigned);
    const { native, captured } = deps([{ status: 'signed', signature: raw }]);
    const outcome = await createNativeSigning(native).createVault(create);
    expect(outcome).toEqual({ kind: 'signed', rawTransaction: `0x${raw}` });
    expect(captured[0]?.request).toEqual({
      kind: 'vault_create',
      walletId: walletIdOf(0),
      chainId: '84532',
      vaultCreate: {
        owner,
        guardian,
        cooldownSecs: 172_800,
        salt: 'cd'.repeat(32),
        nonce: '7',
        maxFeePerGas: '30',
        maxPriorityFeePerGas: '2',
      },
    });
  });

  it('refuses a creation whose signed transaction is not the one that was asked for', async () => {
    const other = await signedHex(
      buildUnsignedTransaction({
        chainId: 84532,
        nonce: 8,
        call: { to: safe, value: 0n, data: '0x1234' },
        gas: 2_000_000n,
        fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
      }),
    );
    const { native } = deps([{ status: 'signed', signature: other }]);
    expect(await createNativeSigning(native).createVault(create)).toEqual({ kind: 'unavailable' });
  });

  it('refuses a creation that sends the guardian anything but the planned reserve', async () => {
    for (const value of [0n, 500_000_000_000_001n]) {
      const other = await signedHex(
        buildUnsignedTransaction({
          chainId: 84532,
          nonce: 7,
          call: { to: safe, value, data: '0x1234' },
          gas: 2_000_000n,
          fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
        }),
      );
      const { native } = deps([{ status: 'signed', signature: other }]);
      expect(await createNativeSigning(native).createVault(create)).toEqual({
        kind: 'unavailable',
      });
    }
  });

  it('refuses a salt that is not 32 bytes before the signer is asked', async () => {
    const { native, captured } = deps([]);
    const outcome = await createNativeSigning(native).createVault({ ...create, salt: '0x1234' });
    expect(outcome).toEqual({ kind: 'unavailable' });
    expect(captured).toHaveLength(0);
  });

  describe('a guardian replacement', () => {
    const delay = '0x5555555555555555555555555555555555555555';
    const canceller = '0x6666666666666666666666666666666666666666';
    const config = {
      chainId: 84532,
      safe,
      delay,
      canceller,
      owner,
      guardian,
      cooldownSecs: 86_400,
      expirationSecs: 604_800,
    } as const;
    const request = {
      walletId: walletIdOf(0),
      config,
      owners: [owner, guardian],
      modules: [config.delay, config.canceller],
      newGuardian: '0x7777777777777777777777777777777777777777',
      safeNonce: 3n,
    } as const;
    const replacement = {
      tx: {
        safe,
        to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
        value: '0',
        data: 'abcd',
        operation: 'delegate_call',
        nonce: '3',
      },
      config: {
        safe,
        delay,
        canceller: '0x8888888888888888888888888888888888888888',
        owner,
        guardian: request.newGuardian,
        cooldownSecs: 86_400,
        expirationSecs: 604_800,
      },
    } as const;

    it('sends fresh reads with no ticket field and returns the transaction the signer signed', async () => {
      const { native, captured } = deps([{ status: 'signed', signature, replacement }]);
      const outcome = await createNativeSigning(native).signReplaceGuardian(request);
      expect(outcome).toEqual({
        kind: 'signed',
        signature: `0x${signature}`,
        tx: {
          chainId: 84532,
          safe: getAddress(safe),
          to: '0x9641d764fc13c8B624c04430C7356C1C7C8102e2',
          value: 0n,
          data: '0xabcd',
          operation: 'delegate_call',
          nonce: 3n,
        },
        after: {
          chainId: 84532,
          safe: getAddress(safe),
          delay: getAddress(delay),
          canceller: getAddress(replacement.config.canceller),
          owner: getAddress(owner),
          guardian: getAddress(request.newGuardian),
          cooldownSecs: 86_400,
          expirationSecs: 604_800,
        },
      });
      const sent = captured[0]?.request;
      expect(sent?.kind).toBe('replace_guardian');
      expect(JSON.stringify(sent)).not.toMatch(/ticket/i);
      expect(sent).toMatchObject({
        chainId: '84532',
        replaceGuardian: { safeNonce: '3', config: { safe, cooldownSecs: 86_400 } },
      });
    });

    it('names only the vault and the pairing on the owner, with no config or guardian', async () => {
      const { native, captured } = deps([{ status: 'signed', signature, replacement }]);
      const outcome = await createNativeSigning(native).signReplaceGuardian({
        ...request,
        successor: 'ab'.repeat(32),
      });
      expect(outcome.kind).toBe('signed');
      const sent = captured[0]?.request;
      expect(sent).toMatchObject({
        kind: 'replace_guardian',
        chainId: '84532',
        replaceGuardian: {
          safe,
          successor: 'ab'.repeat(32),
          owners: [owner, guardian],
          safeNonce: '3',
        },
      });
      const body = JSON.stringify(sent);
      expect(body).not.toMatch(/newGuardian|canceller|cooldownSecs/);
    });

    it('is unavailable when the signer reports no replacement', async () => {
      const { native } = deps([{ status: 'signed', signature }]);
      expect(await createNativeSigning(native).signReplaceGuardian(request)).toEqual({
        kind: 'unavailable',
      });
    });

    it("sends the owner's transaction to be matched and returns it", async () => {
      const proposed = {
        chainId: 84532,
        safe: getAddress(safe),
        to: getAddress('0x9641d764fc13c8B624c04430C7356C1C7C8102e2'),
        value: 0n,
        data: '0xabcd',
        operation: 'delegate_call',
        nonce: 3n,
      } as const;
      const { native, captured } = deps([{ status: 'signed', signature, replacement }]);
      const outcome = await createNativeSigning(native).signReplaceGuardian({
        ...request,
        proposed,
      });
      expect(outcome).toMatchObject({ kind: 'signed', tx: proposed });
      expect(captured[0]?.request).toMatchObject({
        replaceGuardian: {
          proposed: { safe, value: '0', data: 'abcd', operation: 'delegate_call', nonce: '3' },
        },
      });
    });

    it('is unavailable when the signer signed another transaction than the one proposed', async () => {
      const proposed = {
        chainId: 84532,
        safe: getAddress(safe),
        to: getAddress('0x9641d764fc13c8B624c04430C7356C1C7C8102e2'),
        value: 0n,
        data: '0xabce',
        operation: 'delegate_call',
        nonce: 3n,
      } as const;
      const { native } = deps([{ status: 'signed', signature, replacement }]);
      expect(
        await createNativeSigning(native).signReplaceGuardian({ ...request, proposed }),
      ).toEqual({ kind: 'unavailable' });
    });

    it.each([
      ['another Safe', { ...replacement, tx: { ...replacement.tx, safe: owner } }],
      ['another nonce', { ...replacement, tx: { ...replacement.tx, nonce: '4' } }],
      [
        'another vault in the config',
        { ...replacement, config: { ...replacement.config, safe: owner } },
      ],
      [
        'another owner in the config',
        { ...replacement, config: { ...replacement.config, owner: guardian } },
      ],
      ['a malformed address', { ...replacement, tx: { ...replacement.tx, to: '0x12' } }],
      ['a malformed value', { ...replacement, tx: { ...replacement.tx, value: '-1' } }],
      ['upper case data', { ...replacement, tx: { ...replacement.tx, data: 'ABCD' } }],
    ])('is unavailable when the signer reports %s', async (_name, reported) => {
      const { native } = deps([{ status: 'signed', signature, replacement: reported }]);
      expect(await createNativeSigning(native).signReplaceGuardian(request)).toEqual({
        kind: 'unavailable',
      });
    });
  });
});

import type { WalletId } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import type {
  SendTransactionInput,
  SignPersonalMessageInput,
  SignTypedDataInput,
  SigningOutcome,
  SigningService,
} from '../signing/types';
import { PhishingList } from './phishing';
import {
  RequestCoordinator,
  type RequestPresenter,
  type RpcResponse,
  type SessionRequest,
  type SessionView,
  type ToastCode,
  type TokenGateway,
  type WatchAssetPrompt,
} from './requests';

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
const topic = 'topic-a';
const session: SessionView = {
  topic,
  domain: 'app.example.org',
  account,
  walletId: walletIdOf(1),
  chains: [11155111, 84532],
  verified: true,
  verifiedHost: 'app.example.org',
  claimedHost: 'app.example.org',
};

class Harness {
  now = 1_000;
  responses: { topic: string; id: number; response: RpcResponse }[] = [];
  refusals: { code: string; method: string; domain: string }[] = [];
  toasts: { code: ToastCode; domain: string; detail?: string | undefined }[] = [];
  txCalls: SendTransactionInput[] = [];
  messageCalls: SignPersonalMessageInput[] = [];
  typedCalls: SignTypedDataInput[] = [];
  watchPrompts: WatchAssetPrompt[] = [];
  switched: { topic: string; chainId: number }[] = [];
  added: { chainId: number; address: string; hidden: boolean }[] = [];
  signingOutcome: Promise<SigningOutcome> = Promise.resolve({ status: 'signed', result: '0xhash' });
  watchDecision: Promise<'add' | 'cancel'> = Promise.resolve('add');
  onChain: { symbol: string; decimals: number; name?: string } | null = {
    symbol: 'USDC',
    decimals: 6,
  };
  listed: { symbol: string } | null = { symbol: 'USDC' };
  sessions = new Map<string, SessionView>([[topic, session]]);
  mode: 'testnet' | 'mainnet' = 'testnet';
  blockedHosts: string[] = [];
  ended: string[] = [];
  switchWait: Promise<void> = Promise.resolve();
  respondWait: Promise<void> = Promise.resolve();

  readonly signing: SigningService = {
    sendTransaction: (input) => {
      this.txCalls.push(input);
      return this.signingOutcome;
    },
    signPersonalMessage: (input) => {
      this.messageCalls.push(input);
      return this.signingOutcome;
    },
    signTypedData: (input) => {
      this.typedCalls.push(input);
      return this.signingOutcome;
    },
  };

  readonly presenter: RequestPresenter = {
    showRefusal: (info) => {
      this.refusals.push(info);
      return Promise.resolve();
    },
    confirmWatchAsset: (prompt) => {
      this.watchPrompts.push(prompt);
      return this.watchDecision;
    },
    toast: (code, domain, detail) => {
      this.toasts.push({ code, domain, detail });
    },
  };

  readonly tokens: TokenGateway = {
    onChainInfo: () => Promise.resolve(this.onChain),
    listedToken: () => Promise.resolve(this.listed),
    add: (chainId, address, hidden) => {
      this.added.push({ chainId, address, hidden });
      return Promise.resolve();
    },
  };

  /** The wallet the signer says the session may sign with now; null means it is gone from the list. */
  signer: WalletId | null | 'unavailable' = walletIdOf(1);
  coordinator = new RequestCoordinator({
    signerFor: () => Promise.resolve(this.signer),
    nowSeconds: () => this.now,
    sessions: {
      get: (t) => this.sessions.get(t),
      switchChain: (t, chainId) => {
        this.switched.push({ topic: t, chainId });
        return this.switchWait;
      },
    },
    network: () => ({
      mode: this.mode,
      enabledChainIds: new Set(this.mode === 'testnet' ? [11155111, 84532] : [1, 8453]),
    }),
    phishing: () =>
      PhishingList.fromSnapshot({
        block: this.blockedHosts,
        allow: [],
        cursor: '1',
        sourceUpdatedAt: 999,
      }),
    endSession: (t) => {
      this.ended.push(t);
      return Promise.resolve();
    },
    respond: (t, id, response) => {
      this.responses.push({ topic: t, id, response });
      return this.respondWait;
    },
    signing: this.signing,
    presenter: this.presenter,
    tokens: this.tokens,
  });

  request(partial: Partial<SessionRequest> & { method: string }): SessionRequest {
    return {
      topic,
      id: this.responses.length + this.nextId++,
      chainId: 'eip155:11155111',
      params: [],
      ...partial,
    };
  }

  private nextId = 1;

  async send(partial: Partial<SessionRequest> & { method: string }): Promise<SessionRequest> {
    const request = this.request(partial);
    this.coordinator.handle(request);
    await settle();
    return request;
  }

  last(): RpcResponse | undefined {
    return this.responses[this.responses.length - 1]?.response;
  }
}

async function settle(): Promise<void> {
  for (let index = 0; index < 30; index += 1) await Promise.resolve();
}

const tx = { from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' };

describe('session bound to a wallet', () => {
  it('ends the session and answers "not found" without a sheet when the wallet is gone', async () => {
    const h = new Harness();
    h.signer = null;
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.txCalls).toEqual([]);
    expect(h.refusals).toEqual([]);
    expect(h.last()).toEqual({ error: { code: 4100, message: 'Session not found' } });
    expect(h.ended).toEqual([topic]);
  });

  it('refuses only this request, and keeps the session, when the signer could not be read', async () => {
    const h = new Harness();
    h.signer = 'unavailable';
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.txCalls).toEqual([]);
    expect(h.ended).toEqual([]);
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
    h.signer = walletIdOf(1);
    await h.send({ method: 'personal_sign', params: ['0x48', account] });
    expect(h.messageCalls).toHaveLength(1);
  });

  it('signs with the bound wallet for every signing method', async () => {
    const h = new Harness();
    await h.send({ method: 'personal_sign', params: ['0x48', account] });
    await h.send({ method: 'eth_signTypedData_v4', params: [account, '{}'] });
    expect([...h.messageCalls, ...h.typedCalls].map((call) => call.walletId)).toEqual([
      walletIdOf(1),
      walletIdOf(1),
    ]);
  });

  it('refuses a request that names a vault address instead of the connected account', async () => {
    const h = new Harness();
    const safe = '0x00000000000000000000000000000000000000aa';
    await h.send({ method: 'eth_sendTransaction', params: [{ ...tx, from: safe }] });
    expect(h.txCalls).toEqual([]);
    expect(h.refusals.map((refusal) => refusal.code)).toEqual(['account_not_connected']);
  });
});

describe('verification status', () => {
  it('passes the session verification to the signing service with every request', async () => {
    const h = new Harness();
    h.sessions.set(topic, { ...session, verified: false });
    h.coordinator.handle(h.request({ method: 'eth_sendTransaction', params: [tx] }));
    h.coordinator.handle(
      h.request({ id: 2, method: 'personal_sign', params: ['0x68656c6c6f', account] }),
    );
    await settle();
    expect(h.txCalls[0]?.requester).toEqual({
      kind: 'dapp',
      domain: 'app.example.org',
      verified: false,
    });
    expect(h.messageCalls[0]?.requester.verified).toBe(false);
  });
});

describe('a site flagged after the session began', () => {
  async function flaggedRequest(setup: (h: Harness) => Partial<SessionRequest>) {
    const h = new Harness();
    const extra = setup(h);
    await h.send({ method: 'eth_sendTransaction', params: [tx], ...extra });
    return h;
  }

  it.each([
    [
      'its host is on the phishing list',
      (h: Harness) => ((h.blockedHosts = ['app.example.org']), {}),
    ],
    [
      'its registrable domain is on the phishing list',
      (h: Harness) => ((h.blockedHosts = ['example.org']), {}),
    ],
    [
      'the host it claimed on connect is on the phishing list',
      (h: Harness) => (
        h.sessions.set(topic, { ...session, claimedHost: 'claimed.example.net' }),
        (h.blockedHosts = ['claimed.example.net']),
        {}
      ),
    ],
    [
      'the host Verify confirmed is on the phishing list',
      (h: Harness) => (
        h.sessions.set(topic, { ...session, domain: 'claimed.example.net' }),
        (h.blockedHosts = ['app.example.org']),
        {}
      ),
    ],
    [
      'Verify marks it as a scam',
      () => ({ verify: { validation: 'VALID' as const, isScam: true } }),
    ],
    [
      'Verify says the origin does not match',
      () => ({ verify: { validation: 'INVALID' as const, isScam: false } }),
    ],
  ])('refuses, shows the sheet and ends the session when %s', async (_name, setup) => {
    const h = await flaggedRequest(setup);
    expect(h.txCalls).toEqual([]);
    expect(h.refusals.map((entry) => entry.code)).toEqual(['site_flagged']);
    expect(h.ended).toEqual([topic]);
    expect(h.responses).toHaveLength(1);
  });

  it('leaves a site that Verify could not confirm alone', async () => {
    const h = await flaggedRequest(() => ({ verify: { validation: 'UNKNOWN', isScam: false } }));
    expect(h.txCalls).toHaveLength(1);
    expect(h.ended).toEqual([]);
  });
});

describe('refused methods', () => {
  it.each([
    ['eth_sign', 'eth_sign_refused'],
    ['eth_signTypedData', 'old_typed_data_refused'],
    ['eth_signTypedData_v3', 'old_typed_data_refused'],
    ['eth_signTransaction', 'method_unsupported'],
    ['wallet_sendCalls', 'method_unsupported'],
    ['wallet_grantPermissions', 'method_unsupported'],
    ['anything_else', 'method_unsupported'],
  ])('refuses %s with 4200 and the %s sheet', async (method, code) => {
    const h = new Harness();
    await h.send({ method, params: [account, '{}'] });
    expect(h.last()).toEqual({ error: { code: 4200, message: 'Method not supported' } });
    expect(h.refusals).toEqual([{ code, method, domain: 'app.example.org', account }]);
    expect(h.txCalls).toHaveLength(0);
    expect(h.messageCalls).toHaveLength(0);
  });
});

describe('eth_sendTransaction', () => {
  it('sends the dapp transaction to the signing interface and returns the hash', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.txCalls).toEqual([
      {
        requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
        account,
        walletId: walletIdOf(1),
        chainId: 11155111,
        transaction: tx,
        signal: expect.any(AbortSignal) as AbortSignal,
        onSheet: expect.any(Function) as () => void,
        onApproval: expect.any(Function) as () => void,
        retry: expect.any(Object) as object,
        answerByMs: expect.any(Number) as number,
      },
    ]);
    expect(h.last()).toEqual({ result: '0xhash' });
  });

  it('closes a granted approval with the done island, and says nothing for a block', async () => {
    const h = new Harness();
    const shown: { domain: string; amount: string | null }[] = [];
    h.presenter.approved = (info) => {
      shown.push(info);
    };
    const note = {
      chainId: 11155111,
      token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      spender: '0x0000000000000000000000000000000000000001',
      symbol: 'USDC',
      decimals: 6,
      hash: '0xhash',
    } as const;
    h.signing.sendTransaction = (input) => {
      input.onApproval?.({ ...note, outcome: 'granted', amount: 100_000_000n, limited: true });
      input.onApproval?.({ ...note, outcome: 'granted', amount: 2n ** 256n - 1n, limited: false });
      input.onApproval?.({ ...note, outcome: 'blocked', amount: 1n, limited: true, hash: null });
      return h.signingOutcome;
    };
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(shown).toEqual([
      { domain: 'app.example.org', amount: 'up to 100 USDC' },
      { domain: 'app.example.org', amount: 'no limit on USDC' },
    ]);
  });

  it('hands the signing service a way to run the read again, and only while it is reading', async () => {
    const h = new Harness();
    let release: (value: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise((resolve) => {
      release = resolve;
    });
    const pending = h.send({ method: 'eth_sendTransaction', params: [tx] });
    while (h.txCalls.length === 0) await Promise.resolve();
    const asked = jest.fn();
    h.txCalls[0]?.retry?.subscribe(asked);
    const [waiting] = h.coordinator.waiting();
    expect(waiting).toBeDefined();
    h.coordinator.retry(waiting?.topic ?? '', waiting?.id ?? 0);
    expect(asked).toHaveBeenCalledTimes(1);
    h.coordinator.retry('nobody', 1);
    expect(asked).toHaveBeenCalledTimes(1);
    release({ status: 'signed', result: '0xhash' });
    await pending;
  });

  it('records a hand-over only when the read finished and the sheet opened', async () => {
    const h = new Harness();
    let release: (value: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise((resolve) => {
      release = resolve;
    });
    const pending = h.send({ method: 'eth_sendTransaction', params: [tx] });
    while (h.txCalls.length === 0) await Promise.resolve();
    expect(h.coordinator.handedOver()).toEqual([]);
    const [waiting] = h.coordinator.waiting();
    h.txCalls[0]?.onSheet?.();
    expect(h.coordinator.handedOver()).toEqual([
      `${waiting?.topic ?? ''}:${String(waiting?.id ?? 0)}`,
    ]);
    release({ status: 'signed', result: '0xhash' });
    await pending;
  });

  it('does not record a hand-over for a read the user declined', async () => {
    const h = new Harness();
    let release: (value: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise((resolve) => {
      release = resolve;
    });
    const pending = h.send({ method: 'eth_sendTransaction', params: [tx] });
    while (h.txCalls.length === 0) await Promise.resolve();
    const [waiting] = h.coordinator.waiting();
    h.coordinator.decline(waiting?.topic ?? '', waiting?.id ?? 0);
    expect(h.coordinator.handedOver()).toEqual([]);
    release({ status: 'rejected' });
    await pending;
  });

  it('answers 4001 when the user rejects', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'rejected' });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
  });

  it.each([
    ['request_invalid'],
    ['network_unreachable'],
    ['would_fail'],
    ['limit_failed'],
    ['signing_unavailable'],
    ['send_failed'],
  ] as const)('tells the user why when the request ended with %s', async (reason) => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'refused', reason });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
    expect(h.refusals).toEqual([
      { code: reason, method: 'eth_sendTransaction', domain: 'app.example.org', account },
    ]);
  });

  it('shows nothing extra when the native sheet already explained the refusal', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'refused' });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.refusals).toEqual([]);
  });

  it('tells the user when something unexpected stopped the request', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.reject(new Error('native module failed'));
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
    expect(h.refusals.map((r) => r.code)).toEqual(['request_failed']);
  });

  it('answers 4001 without detail when the core refused', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'refused' });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
  });

  it('rejects a from address that is not the session account, without signing', async () => {
    const h = new Harness();
    await h.send({
      method: 'eth_sendTransaction',
      params: [{ ...tx, from: '0x0000000000000000000000000000000000000001' }],
    });
    expect(h.last()).toEqual({ error: { code: 4100, message: 'Account not connected' } });
    expect(h.refusals[0]?.code).toBe('account_not_connected');
    expect(h.txCalls).toHaveLength(0);
  });

  it('compares addresses case-insensitively', async () => {
    const h = new Harness();
    await h.send({
      method: 'eth_sendTransaction',
      params: [{ ...tx, from: account.toLowerCase() }],
    });
    expect(h.txCalls).toHaveLength(1);
  });

  it('rejects contract creation', async () => {
    const h = new Harness();
    const creation = { from: tx.from, value: tx.value };
    await h.send({ method: 'eth_sendTransaction', params: [creation] });
    expect(h.last()).toEqual({
      error: { code: 4200, message: 'Contract creation is not supported' },
    });
    expect(h.refusals[0]?.code).toBe('contract_creation_refused');
    expect(h.txCalls).toHaveLength(0);
  });

  it('sends a transaction whose own chain matches the request, in any of the usual spellings', async () => {
    for (const chainId of ['0xaa36a7', 11155111, '11155111']) {
      const h = new Harness();
      await h.send({ method: 'eth_sendTransaction', params: [{ ...tx, chainId }] });
      expect(h.txCalls).toHaveLength(1);
    }
  });

  it.each([['0x1'], [1], ['1'], ['mainnet'], ['0x0'], [{}], [true]])(
    'refuses a transaction that names another chain (%j) without opening the sheet',
    async (chainId) => {
      const h = new Harness();
      await h.send({ method: 'eth_sendTransaction', params: [{ ...tx, chainId }] });
      expect(h.last()).toEqual({
        error: { code: -32602, message: 'Transaction chain does not match the request' },
      });
      expect(h.refusals).toEqual([
        {
          code: 'chain_mismatch',
          method: 'eth_sendTransaction',
          domain: 'app.example.org',
          account,
          chainId: 11155111,
        },
      ]);
      expect(h.txCalls).toHaveLength(0);
    },
  );

  it('rejects a request on a chain the session does not hold', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params: [tx], chainId: 'eip155:421614' });
    expect(h.last()).toEqual({ error: { code: 5100, message: 'Chain not approved' } });
    expect(h.txCalls).toHaveLength(0);
  });

  it('rejects an approved chain that is no longer enabled', async () => {
    const h = new Harness();
    h.mode = 'mainnet';
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 5100, message: 'Chain not approved' } });
  });

  it.each([[[]], [['not an object']], [[tx, tx]], [null]])(
    'rejects malformed params %j',
    async (params) => {
      const h = new Harness();
      await h.send({ method: 'eth_sendTransaction', params });
      expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
      expect(h.txCalls).toHaveLength(0);
    },
  );
});

describe('personal_sign', () => {
  const hex = '0x48656c6c6f';

  it('passes hex message bytes through', async () => {
    const h = new Harness();
    await h.send({ method: 'personal_sign', params: [hex, account] });
    expect(h.messageCalls).toEqual([
      {
        requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
        account,
        walletId: walletIdOf(1),
        chainId: 11155111,
        messageHex: '48656c6c6f',
        signal: expect.any(AbortSignal) as AbortSignal,
        onSheet: expect.any(Function) as () => void,
      },
    ]);
    expect(h.last()).toEqual({ result: '0xhash' });
  });

  it('encodes a plain text message as UTF-8 bytes', async () => {
    const h = new Harness();
    await h.send({ method: 'personal_sign', params: ['Hello', account] });
    expect(h.messageCalls[0]?.messageHex).toBe('48656c6c6f');
  });

  it('rejects an address that is not the session account', async () => {
    const h = new Harness();
    await h.send({
      method: 'personal_sign',
      params: [hex, '0x0000000000000000000000000000000000000001'],
    });
    expect(h.last()).toEqual({ error: { code: 4100, message: 'Account not connected' } });
    expect(h.messageCalls).toHaveLength(0);
  });

  it('rejects malformed params and over-long messages', async () => {
    const h = new Harness();
    await h.send({ method: 'personal_sign', params: [hex] });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
    await h.send({ method: 'personal_sign', params: ['a'.repeat(100_001), account] });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
    expect(h.messageCalls).toHaveLength(0);
  });
});

describe('chain switching', () => {
  it.each(['wallet_switchEthereumChain', 'wallet_addEthereumChain'])(
    'never adds a chain to the connection through %s',
    async (method) => {
      const h = new Harness();
      h.mode = 'mainnet';
      await h.send({ method, params: [{ chainId: '0x1' }] });
      expect(h.switched).toEqual([]);
      expect(h.last()).toEqual({ error: { code: 5100, message: 'Chain not approved' } });
      expect(h.refusals).toEqual([
        { code: 'chain_not_in_session', method, domain: 'app.example.org', account, chainId: 1 },
      ]);
    },
  );

  it('switches to an enabled chain of the current mode and tells the user', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    expect(h.switched).toEqual([{ topic, chainId: 84532 }]);
    expect(h.toasts).toEqual([
      { code: 'network_switched', domain: 'app.example.org', detail: 'Base Sepolia' },
    ]);
    expect(h.last()).toEqual({ result: null });
  });

  it('ignores RPC URLs, names and icons that wallet_addEthereumChain carries', async () => {
    const h = new Harness();
    await h.send({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: '0x14a34',
          rpcUrls: ['https://evil.example'],
          chainName: 'x',
          iconUrls: ['https://i'],
        },
      ],
    });
    expect(h.switched).toEqual([{ topic, chainId: 84532 }]);
  });

  it('answers 4902 with the unknown-chain sheet for an unknown chain', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x38' }] });
    expect(h.last()).toEqual({ error: { code: 4902, message: 'Unrecognized chain' } });
    expect(h.refusals[0]).toEqual({
      code: 'chain_unsupported',
      method: 'wallet_switchEthereumChain',
      domain: 'app.example.org',
      account,
      chainId: 56,
    });
    expect(h.switched).toHaveLength(0);
  });

  it('answers 4902 with the mainnet message for a chain of the other mode', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] });
    expect(h.last()).toEqual({ error: { code: 4902, message: 'Unrecognized chain' } });
    expect(h.refusals[0]?.code).toBe('mainnet_off');
  });

  it('rejects malformed chain ids', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: 'one' }] });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
  });
});

describe('wallet_watchAsset', () => {
  const token = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
  const params = (symbol = 'USDC') => ({
    type: 'ERC20',
    options: { address: token, symbol, decimals: 6, image: 'https://img.example/x.png' },
  });

  it('offers a listed token whose symbol matches', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_watchAsset', params: params() });
    expect(h.watchPrompts).toEqual([
      {
        kind: 'listed',
        domain: 'app.example.org',
        chainId: 11155111,
        symbol: 'USDC',
        address: token,
        decimals: 6,
      },
    ]);
    expect(h.added).toEqual([{ chainId: 11155111, address: token, hidden: false }]);
    expect(h.last()).toEqual({ result: true });
  });

  it('carries the contract name, cleaned and bounded, when it differs from the symbol', async () => {
    const h = new Harness();
    h.onChain = { symbol: 'PEPE', name: 'Pe\u202Epe\n'.padEnd(80, 'e'), decimals: 18 };
    await h.send({ method: 'wallet_watchAsset', params: params('PEPE') });
    const [prompt] = h.watchPrompts;
    expect(prompt?.name).toBeDefined();
    expect(prompt?.name).not.toMatch(/[\u202E\n]/u);
    expect(Array.from(prompt?.name ?? '')).toHaveLength(40);
  });

  it('leaves the name out when it is the symbol or the contract has none', async () => {
    const h = new Harness();
    h.onChain = { symbol: 'USDC', name: 'USDC', decimals: 6 };
    await h.send({ method: 'wallet_watchAsset', params: params() });
    expect(h.watchPrompts[0]).not.toHaveProperty('name');
  });

  it('flags a listed token whose symbol differs from the dapp and uses the list name', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_watchAsset', params: params('USDT') });
    expect(h.watchPrompts[0]).toEqual({
      kind: 'symbol_mismatch',
      domain: 'app.example.org',
      chainId: 11155111,
      symbol: 'USDC',
      claimedSymbol: 'USDT',
      address: token,
      decimals: 6,
    });
    expect(h.added[0]?.hidden).toBe(false);
  });

  it('adds an unlisted token to Hidden only', async () => {
    const h = new Harness();
    h.listed = null;
    await h.send({ method: 'wallet_watchAsset', params: params() });
    expect(h.watchPrompts[0]?.kind).toBe('unlisted');
    expect(h.added).toEqual([{ chainId: 11155111, address: token, hidden: true }]);
  });

  it('adds nothing and answers 4001 when the user cancels', async () => {
    const h = new Harness();
    h.watchDecision = Promise.resolve('cancel');
    await h.send({ method: 'wallet_watchAsset', params: params() });
    expect(h.added).toHaveLength(0);
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
  });

  it('refuses token types other than ERC20 with 4200', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_watchAsset', params: { ...params(), type: 'ERC721' } });
    expect(h.last()).toEqual({ error: { code: 4200, message: 'Method not supported' } });
  });

  it('rejects a token that is not a contract on this chain', async () => {
    const h = new Harness();
    h.onChain = null;
    await h.send({ method: 'wallet_watchAsset', params: params() });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
    expect(h.watchPrompts).toHaveLength(0);
  });

  it('rejects an invalid address', async () => {
    const h = new Harness();
    await h.send({
      method: 'wallet_watchAsset',
      params: { type: 'ERC20', options: { address: '0x123', symbol: 'X', decimals: 18 } },
    });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
  });
});

describe('request hygiene', () => {
  it('rejects a request for an unknown session', async () => {
    const h = new Harness();
    await h.send({ topic: 'other', method: 'personal_sign', params: ['Hi', account] });
    expect(h.last()).toEqual({ error: { code: 4100, message: 'Session not found' } });
  });

  it('ignores a request id it has already seen for the session', async () => {
    const h = new Harness();
    const first = await h.send({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x14a34' }],
    });
    h.coordinator.handle(first);
    await settle();
    expect(h.responses).toHaveLength(1);
    expect(h.switched).toHaveLength(1);
  });

  it('rejects an expired request with 5000 and tells the user once per session', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params: [tx], expiryTimestamp: 999 });
    await h.send({ method: 'eth_sendTransaction', params: [tx], expiryTimestamp: 999 });
    expect(h.last()).toEqual({ error: { code: 5000, message: 'Request expired' } });
    expect(h.txCalls).toHaveLength(0);
    expect(h.toasts.filter((toast) => toast.code === 'request_expired')).toHaveLength(1);
  });

  // A deadline that cannot be read must not become no deadline at all.
  it.each([[Number.NaN], [Number.POSITIVE_INFINITY], ['4000000000'], [null]])(
    'rejects a request whose expiry is %p as already expired',
    async (expiry) => {
      const h = new Harness();
      await h.send({
        method: 'eth_sendTransaction',
        params: [tx],
        expiryTimestamp: expiry as number,
      });
      expect(h.last()).toEqual({ error: { code: 5000, message: 'Request expired' } });
      expect(h.txCalls).toHaveLength(0);
    },
  );

  it('rejects a queued request whose expiry passes while it waits', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise((resolve) => {
      release = resolve;
    });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    const waiting = h.request({
      method: 'eth_sendTransaction',
      params: [tx],
      expiryTimestamp: 1_030,
    });
    h.coordinator.handle(waiting);
    h.now = 1_100;
    release({ status: 'rejected' });
    await settle();
    expect(h.txCalls).toHaveLength(1);
    expect(h.responses.find((r) => r.id === waiting.id)?.response).toEqual({
      error: { code: 5000, message: 'Request expired' },
    });
  });

  it('shows one prompt at a time, in arrival order, across sessions', async () => {
    const h = new Harness();
    h.sessions.set('topic-b', { ...session, topic: 'topic-b', domain: 'b.example.org' });
    const releases: ((outcome: SigningOutcome) => void)[] = [];
    h.signingOutcome = new Promise((resolve) => releases.push(resolve));
    const first = h.request({ method: 'eth_sendTransaction', params: [tx] });
    const second = h.request({ topic: 'topic-b', method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.handle(first);
    h.coordinator.handle(second);
    await settle();
    expect(h.txCalls.map((call) => call.requester.domain)).toEqual(['app.example.org']);
    h.signingOutcome = Promise.resolve({ status: 'signed', result: '0x2' });
    releases[0]?.({ status: 'signed', result: '0x1' });
    await settle();
    expect(h.txCalls.map((call) => call.requester.domain)).toEqual([
      'app.example.org',
      'b.example.org',
    ]);
    expect(h.responses.map((r) => r.id)).toEqual([first.id, second.id]);
  });

  it('declines an eleventh request inside a minute and tells the user once', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'rejected' });
    for (let index = 0; index < 10; index += 1) {
      await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    }
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    expect(h.responses.slice(-2).map((r) => r.response)).toEqual([
      { error: { code: -32005, message: 'Too many requests' } },
      { error: { code: -32005, message: 'Too many requests' } },
    ]);
    expect(h.toasts.filter((toast) => toast.code === 'request_rate_limited')).toHaveLength(1);
    h.now += 61;
    await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    expect(h.last()).toEqual({ result: null });
  });

  it('declines a sixth waiting request for one session', async () => {
    const h = new Harness();
    h.signingOutcome = new Promise(() => undefined);
    for (let index = 0; index < 7; index += 1) {
      h.coordinator.handle(h.request({ method: 'eth_sendTransaction', params: [tx] }));
    }
    await settle();
    expect(
      h.responses.filter((r) => 'error' in r.response && r.response.error.code === -32005),
    ).toHaveLength(1);
  });

  it('does not count another session against the limit', async () => {
    const h = new Harness();
    h.sessions.set('topic-b', { ...session, topic: 'topic-b' });
    for (let index = 0; index < 10; index += 1) {
      await h.send({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] });
    }
    await h.send({
      topic: 'topic-b',
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x14a34' }],
    });
    expect(h.last()).toEqual({ result: null });
  });

  it('names the sites whose requests were still waiting when it closed', async () => {
    const h = new Harness();
    h.signingOutcome = new Promise(() => undefined);
    h.coordinator.handle(h.request({ id: 1, method: 'eth_sendTransaction', params: [tx] }));
    h.coordinator.handle(h.request({ id: 2, method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.coordinator.close()).toEqual(['app.example.org', 'app.example.org']);
  });

  it('declines a request queued behind the one on screen, and never shows it later', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((resolve) => {
      release = resolve;
    });
    h.coordinator.handle(h.request({ id: 1, method: 'eth_sendTransaction', params: [tx] }));
    h.coordinator.handle(h.request({ id: 2, method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.txCalls).toHaveLength(1);
    h.coordinator.close();
    await h.coordinator.drain();
    expect(h.responses.filter((r) => r.id === 2)).toEqual([
      { topic, id: 2, response: { error: { code: 4001, message: 'User rejected the request' } } },
    ]);
    release({ status: 'rejected' });
    await settle();
    expect(h.txCalls).toHaveLength(1);
  });

  it('counts every request that was waiting, across sites', async () => {
    const h = new Harness();
    h.sessions.set('topic-b', { ...session, topic: 'topic-b', domain: 'other.example.org' });
    h.signingOutcome = new Promise(() => undefined);
    h.coordinator.handle(h.request({ id: 1, method: 'eth_sendTransaction', params: [tx] }));
    h.coordinator.handle(
      h.request({ topic: 'topic-b', id: 2, method: 'eth_sendTransaction', params: [tx] }),
    );
    h.coordinator.handle(h.request({ id: 3, method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.coordinator.close().sort()).toEqual([
      'app.example.org',
      'app.example.org',
      'other.example.org',
    ]);
  });

  it('names nothing when no request was waiting', async () => {
    const h = new Harness();
    h.coordinator.handle(h.request({ method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.coordinator.close()).toEqual([]);
  });

  it('stops handling requests once closed', async () => {
    const h = new Harness();
    h.coordinator.close();
    h.coordinator.handle(h.request({ method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.txCalls).toHaveLength(0);
    expect(h.responses).toHaveLength(0);
  });
});

describe('input validation boundaries', () => {
  const invalid = { error: { code: -32602, message: 'Invalid params' } };
  // The same account with one letter's case flipped: not EIP-55, but still the same address.
  const miscased = '0x52908400098527886e0F7030069857D2E4169EE7';

  it('accepts a sender whose checksum casing is wrong, as the dapp may send any casing', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params: [{ ...tx, from: miscased }] });
    expect(h.txCalls).toHaveLength(1);
  });

  it('accepts a personal_sign address with wrong checksum casing', async () => {
    const h = new Harness();
    await h.send({ method: 'personal_sign', params: ['0x41', miscased] });
    expect(h.messageCalls).toHaveLength(1);
  });

  it('accepts a watched token address with wrong checksum casing and shows it checksummed', async () => {
    const h = new Harness();
    await h.send({
      method: 'wallet_watchAsset',
      params: {
        type: 'ERC20',
        options: {
          address: '0xa0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
          symbol: 'USDC',
          decimals: 6,
        },
      },
    });
    expect(h.watchPrompts[0]?.address).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
  });

  it.each([null, '', undefined])(
    'refuses a transaction with to = %j as contract creation',
    async (to) => {
      const h = new Harness();
      await h.send({ method: 'eth_sendTransaction', params: [{ from: account, to }] });
      expect(h.refusals.map((r) => r.code)).toEqual(['contract_creation_refused']);
      expect(h.txCalls).toHaveLength(0);
    },
  );

  it('shows no chain on a refusal that is not about a chain', async () => {
    const h = new Harness();
    await h.send({
      method: 'eth_sendTransaction',
      params: [{ ...tx, from: '0x0000000000000000000000000000000000000001' }],
    });
    expect(h.refusals[0]).toStrictEqual({
      code: 'account_not_connected',
      method: 'eth_sendTransaction',
      domain: 'app.example.org',
      account,
    });
  });

  it.each(['eth_sendTransaction', 'wallet_switchEthereumChain', 'wallet_watchAsset'])(
    'answers invalid params when %s carries null params',
    async (method) => {
      const h = new Harness();
      await h.send({ method, params: null });
      expect(h.last()).toEqual(invalid);
    },
  );

  it.each([
    ['an array in place of the transaction', [[tx]]],
    ['two transactions', [tx, tx]],
    ['no transaction', []],
  ])('answers invalid params for %s', async (_name, params) => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params });
    expect(h.last()).toEqual(invalid);
    expect(h.txCalls).toHaveLength(0);
  });

  describe('personal_sign message', () => {
    const signed = async (message: string): Promise<string | undefined> => {
      const h = new Harness();
      await h.send({ method: 'personal_sign', params: [message, account] });
      return h.messageCalls[0]?.messageHex;
    };

    it('answers invalid params for an object in place of the params list', async () => {
      const h = new Harness();
      await h.send({ method: 'personal_sign', params: { message: '0x41', address: account } });
      expect(h.last()).toEqual(invalid);
    });

    it('accepts a message of exactly the size limit and rejects one more', async () => {
      const limit = 'a'.repeat(100_000);
      expect(await signed(limit)).toHaveLength(200_000);
      expect(await signed(`${limit}a`)).toBeUndefined();
    });

    it('lowercases hex bytes', async () => {
      expect(await signed('0xABcd')).toBe('abcd');
    });

    it('signs an empty hex message as zero bytes', async () => {
      expect(await signed('0x')).toBe('');
    });

    it.each(['0xabc', 'zz0x41', '0x41zz', '0x4 1'])(
      'treats %j as text, not as hex bytes',
      async (message) => {
        const expected = Buffer.from(message, 'utf8').toString('hex');
        expect(await signed(message)).toBe(expected);
      },
    );
  });

  describe('watched token symbol and decimals', () => {
    const watch = (symbol: unknown, decimals: unknown = 6) => ({
      type: 'ERC20',
      options: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol, decimals },
    });

    it('rejects an empty symbol', async () => {
      const h = new Harness();
      await h.send({ method: 'wallet_watchAsset', params: watch('') });
      expect(h.last()).toEqual(invalid);
      expect(h.watchPrompts).toHaveLength(0);
    });

    it('accepts a symbol of exactly 32 characters and rejects 33', async () => {
      const h = new Harness();
      await h.send({ method: 'wallet_watchAsset', params: watch('X'.repeat(32)) });
      expect(h.watchPrompts).toHaveLength(1);
      await h.send({ method: 'wallet_watchAsset', params: watch('X'.repeat(33)) });
      expect(h.last()).toEqual(invalid);
      expect(h.watchPrompts).toHaveLength(1);
    });

    it.each(['6', 6.5, null])('rejects decimals %j', async (decimals) => {
      const h = new Harness();
      await h.send({ method: 'wallet_watchAsset', params: watch('USDC', decimals) });
      expect(h.last()).toEqual(invalid);
    });
  });
});

describe('request timing boundaries', () => {
  const switchTo = { method: 'wallet_switchEthereumChain', params: [{ chainId: '0x14a34' }] };

  it('treats a request that expires this very second as expired', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_sendTransaction', params: [tx], expiryTimestamp: 1_000 });
    expect(h.last()).toEqual({ error: { code: 5000, message: 'Request expired' } });
    await h.send({ method: 'eth_sendTransaction', params: [tx], expiryTimestamp: 1_001 });
    expect(h.txCalls).toHaveLength(1);
  });

  it('opens the window again exactly one minute after the first request', async () => {
    const h = new Harness();
    for (let index = 0; index < 10; index += 1) await h.send(switchTo);
    await h.send(switchTo);
    expect(h.last()).toEqual({ error: { code: -32005, message: 'Too many requests' } });
    h.now = 1_059;
    await h.send(switchTo);
    expect(h.last()).toEqual({ error: { code: -32005, message: 'Too many requests' } });
    h.now = 1_060;
    await h.send(switchTo);
    expect(h.last()).toEqual({ result: null });
  });

  it('answers a request that lands on a full window one second before it frees up', async () => {
    const h = new Harness();
    for (let index = 0; index < 10; index += 1) await h.send(switchTo);
    h.now = 1_059;
    await h.send(switchTo);
    expect(h.last()).toEqual({ error: { code: -32005, message: 'Too many requests' } });
  });

  describe('replay memory', () => {
    const replayAfter = async (count: number): Promise<{ first: number; second: number }> => {
      const h = new Harness();
      const call = (id: number): SessionRequest => ({
        topic,
        id,
        chainId: 'eip155:11155111',
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x14a34' }],
      });
      for (let id = 1; id <= count; id += 1) {
        h.now += 61;
        h.coordinator.handle(call(id));
        await settle();
      }
      const before = h.responses.length;
      h.now += 61;
      h.coordinator.handle(call(2));
      await settle();
      const afterSecond = h.responses.length;
      h.now += 61;
      h.coordinator.handle(call(1));
      await settle();
      return { first: h.responses.length - afterSecond, second: afterSecond - before };
    };

    it('still remembers the oldest id after exactly 1000 requests', async () => {
      expect(await replayAfter(1_000)).toEqual({ first: 0, second: 0 });
    });

    it('forgets only the oldest id once 1001 have been seen', async () => {
      expect(await replayAfter(1_001)).toEqual({ first: 1, second: 0 });
    });
  });
});

describe('a request open when the wallet locks', () => {
  it('withdraws the open request, and nothing it later reports reaches the screen', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((resolve) => {
      release = resolve;
    });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.close();
    expect(h.txCalls[0]).toHaveProperty('signal.aborted', true);
    release({ status: 'refused', reason: 'would_fail' });
    await settle();
    expect(h.refusals).toEqual([]);
  });

  it('answers the open request with a rejection at once, and only once', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((resolve) => {
      release = resolve;
    });
    const open = await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.close();
    expect(h.responses).toEqual([
      {
        topic,
        id: open.id,
        response: { error: { code: 4001, message: 'User rejected the request' } },
      },
    ]);
    release({ status: 'signed', result: '0xhash' });
    await settle();
    await h.coordinator.drain();
    expect(h.responses).toHaveLength(1);
  });

  it('does not answer an open request twice when it throws after the lock', async () => {
    const h = new Harness();
    let fail: (error: Error) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((_resolve, reject) => {
      fail = reject;
    });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.close();
    fail(new Error('native module gone'));
    await settle();
    expect(h.responses).toHaveLength(1);
  });

  it('shows no failure sheet when the request throws after it was withdrawn', async () => {
    const h = new Harness();
    let fail: (error: Error) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((_resolve, reject) => {
      fail = reject;
    });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.close();
    fail(new Error('native module gone'));
    await settle();
    expect(h.refusals).toEqual([]);
  });

  it('does not open the add-token card for a request withdrawn while the token was read', async () => {
    const h = new Harness();
    let release: (info: { symbol: string; decimals: number }) => void = () => undefined;
    jest.spyOn(h.tokens, 'onChainInfo').mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    await h.send({
      method: 'wallet_watchAsset',
      params: [
        {
          type: 'ERC20',
          options: {
            address: '0x000000000000000000000000000000000000dEaD',
            symbol: 'USDC',
            decimals: 6,
          },
        },
      ],
    });
    h.coordinator.close();
    release({ symbol: 'USDC', decimals: 6 });
    await settle();
    expect(h.watchPrompts).toEqual([]);
    expect(h.added).toEqual([]);
  });

  it('shows no network toast for a switch withdrawn while the session was updated', async () => {
    const h = new Harness();
    let release: () => void = () => undefined;
    h.switchWait = new Promise<void>((resolve) => {
      release = resolve;
    });
    await h.send({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x14a34' }],
    });
    h.coordinator.close();
    release();
    await settle();
    expect(h.toasts).toEqual([]);
  });

  it('shows no refusal sheet for a request withdrawn while its answer was sent', async () => {
    const h = new Harness();
    let release: () => void = () => undefined;
    h.respondWait = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.signingOutcome = Promise.resolve({ status: 'refused', reason: 'would_fail' });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.close();
    release();
    await settle();
    expect(h.refusals).toEqual([]);
  });

  it('does not count a refusal sheet that was already answered', async () => {
    const h = new Harness();
    jest.spyOn(h.presenter, 'showRefusal').mockImplementation(() => new Promise(() => undefined));
    await h.send({ method: 'eth_sign', params: [account, '0x00'] });
    expect(h.coordinator.close()).toEqual([]);
  });

  it('does not count a request the dapp was already answered for', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'refused', reason: 'would_fail' });
    jest.spyOn(h.presenter, 'showRefusal').mockImplementation(() => new Promise(() => undefined));
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.coordinator.close()).toEqual([]);
  });
});

describe('a request withdrawn because its session ended', () => {
  it('is not answered as a flagged site', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((resolve) => {
      release = resolve;
    });
    const open = await h.send({ method: 'eth_sendTransaction', params: [tx] });
    h.coordinator.sessionEnded(topic);
    release({ status: 'signed', result: '0xhash' });
    await settle();
    expect(h.responses.find((r) => r.id === open.id)?.response).toEqual({
      error: { code: 4001, message: 'User rejected the request' },
    });
  });
});

describe('unexpected failures', () => {
  it('answers a rejection when the signing interface throws, and keeps serving', async () => {
    const h = new Harness();
    jest.spyOn(h.signing, 'sendTransaction').mockRejectedValueOnce(new Error('native module gone'));
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ result: '0xhash' });
  });
});

describe('eth_signTypedData_v4', () => {
  const json = '{"types":{},"primaryType":"X","domain":{},"message":{}}';

  it('sends the JSON exactly as the dapp sent it to the signer', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_signTypedData_v4', params: [account, json] });
    expect(h.typedCalls).toEqual([
      {
        requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
        account,
        walletId: walletIdOf(1),
        chainId: 11155111,
        json,
        signal: expect.any(AbortSignal) as AbortSignal,
        onSheet: expect.any(Function) as () => void,
      },
    ]);
    expect(h.last()).toEqual({ result: '0xhash' });
  });

  // Replay across chains: a permit signed for one network must not be accepted as another's.
  // The core refuses a domain chain that differs from the chain handed to it, so the request's
  // own chain is what has to arrive, never the session's first chain.
  it('hands the signer the chain of the request, not the first chain of the session', async () => {
    const h = new Harness();
    const permit = JSON.stringify({
      types: {},
      primaryType: 'Permit',
      domain: { chainId: 11155111 },
      message: {},
    });
    await h.send({
      method: 'eth_signTypedData_v4',
      chainId: 'eip155:84532',
      params: [account, permit],
    });
    expect(h.typedCalls.map((call) => call.chainId)).toEqual([84532]);
  });

  it('serialises an object payload and answers 4001 when the user rejects', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'rejected' });
    await h.send({ method: 'eth_signTypedData_v4', params: [account, { primaryType: 'X' }] });
    expect(h.typedCalls[0]?.json).toBe('{"primaryType":"X"}');
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
  });

  it('rejects a payload over 64 KiB and malformed params without signing', async () => {
    const h = new Harness();
    await h.send({ method: 'eth_signTypedData_v4', params: [account, 'x'.repeat(65_537)] });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
    await h.send({ method: 'eth_signTypedData_v4', params: [account] });
    expect(h.last()).toEqual({ error: { code: -32602, message: 'Invalid params' } });
    expect(h.typedCalls).toHaveLength(0);
  });

  it('refuses another account', async () => {
    const h = new Harness();
    await h.send({
      method: 'eth_signTypedData_v4',
      params: ['0x000000000000000000000000000000000000dEaD', json],
    });
    expect(h.typedCalls).toHaveLength(0);
    expect(h.refusals[0]?.code).toBe('account_not_connected');
  });
});

describe('a request waiting behind another prompt', () => {
  function deferred() {
    let resolve: (outcome: SigningOutcome) => void = () => undefined;
    const promise = new Promise<SigningOutcome>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it('is not shown once the site is listed as phishing while it waits', async () => {
    const h = new Harness();
    const first = deferred();
    h.signingOutcome = first.promise;
    await h.send({ id: 1, method: 'eth_sendTransaction', params: [tx] });
    await h.send({ id: 2, method: 'eth_sendTransaction', params: [tx] });
    expect(h.txCalls).toHaveLength(1);

    h.blockedHosts = ['app.example.org'];
    first.resolve({ status: 'rejected' });
    await settle();

    expect(h.txCalls).toHaveLength(1);
  });

  it('is not shown after a later request from the same site was flagged', async () => {
    const h = new Harness();
    const first = deferred();
    h.signingOutcome = first.promise;
    await h.send({ id: 1, method: 'personal_sign', params: ['0x68656c6c6f', account] });
    await h.send({ id: 2, method: 'eth_sendTransaction', params: [tx] });
    await h.send({
      id: 3,
      method: 'personal_sign',
      params: ['0x68656c6c6f', account],
      verify: { validation: 'VALID', isScam: true },
    });
    expect(h.ended).toEqual([topic]);

    first.resolve({ status: 'rejected' });
    await settle();

    expect(h.txCalls).toEqual([]);
  });

  it('is not shown once the user ended the session while it waits', async () => {
    const h = new Harness();
    const first = deferred();
    h.signingOutcome = first.promise;
    await h.send({ id: 1, method: 'personal_sign', params: ['0x68656c6c6f', account] });
    await h.send({ id: 2, method: 'eth_sendTransaction', params: [tx] });

    h.sessions.delete(topic);
    first.resolve({ status: 'rejected' });
    await settle();

    expect(h.txCalls).toEqual([]);
  });
});

describe('a request already open when its site is flagged', () => {
  // Draining the queue leaves the prompt that is on screen. Without a way to withdraw it, the
  // person can still approve a transaction from a site the wallet has just disconnected as
  // unsafe, and the signing service broadcasts it.
  it('withdraws the open prompt once a later request flags the site', async () => {
    const h = new Harness();
    h.signingOutcome = new Promise<SigningOutcome>(() => undefined);
    await h.send({ id: 1, method: 'eth_sendTransaction', params: [tx] });
    expect(h.txCalls).toHaveLength(1);

    await h.send({
      id: 2,
      method: 'personal_sign',
      params: ['0x68656c6c6f', account],
      verify: { validation: 'VALID', isScam: true },
    });
    expect(h.ended).toEqual([topic]);

    expect(h.txCalls[0]).toHaveProperty('signal.aborted', true);
  });

  it('answers the open request as flagged, even if the signer then reports a signature', async () => {
    const h = new Harness();
    let release: (outcome: SigningOutcome) => void = () => undefined;
    h.signingOutcome = new Promise<SigningOutcome>((resolve) => {
      release = resolve;
    });
    const open = await h.send({ method: 'eth_sendTransaction', params: [tx] });
    await h.send({
      method: 'personal_sign',
      params: ['0x68656c6c6f', account],
      verify: { validation: 'VALID', isScam: true },
    });
    release({ status: 'signed', result: '0xhash' });
    await settle();
    expect(h.responses.find((r) => r.id === open.id)?.response).toEqual({
      error: { code: 4100, message: 'Site flagged' },
    });
  });
});

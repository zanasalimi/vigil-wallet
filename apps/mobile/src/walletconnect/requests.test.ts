import type {
  SendTransactionInput,
  SignPersonalMessageInput,
  SigningOutcome,
  SigningService,
} from '../signing/types';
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
  chains: [11155111, 84532],
  verified: true,
};

class Harness {
  now = 1_000;
  responses: { topic: string; id: number; response: RpcResponse }[] = [];
  refusals: { code: string; method: string; domain: string }[] = [];
  toasts: { code: ToastCode; domain: string; detail?: string | undefined }[] = [];
  txCalls: SendTransactionInput[] = [];
  messageCalls: SignPersonalMessageInput[] = [];
  watchPrompts: WatchAssetPrompt[] = [];
  switched: { topic: string; chainId: number }[] = [];
  added: { chainId: number; address: string; hidden: boolean }[] = [];
  signingOutcome: Promise<SigningOutcome> = Promise.resolve({ status: 'signed', result: '0xhash' });
  watchDecision: Promise<'add' | 'cancel'> = Promise.resolve('add');
  onChain: { symbol: string; decimals: number } | null = { symbol: 'USDC', decimals: 6 };
  listed: { symbol: string } | null = { symbol: 'USDC' };
  sessions = new Map<string, SessionView>([[topic, session]]);
  mode: 'testnet' | 'mainnet' = 'testnet';

  readonly signing: SigningService = {
    sendTransaction: (input) => {
      this.txCalls.push(input);
      return this.signingOutcome;
    },
    signPersonalMessage: (input) => {
      this.messageCalls.push(input);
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

  coordinator = new RequestCoordinator({
    nowSeconds: () => this.now,
    sessions: {
      get: (t) => this.sessions.get(t),
      switchChain: (t, chainId) => {
        this.switched.push({ topic: t, chainId });
        return Promise.resolve();
      },
    },
    network: () => ({
      mode: this.mode,
      enabledChainIds: new Set(this.mode === 'testnet' ? [11155111, 84532] : [1, 8453]),
    }),
    respond: (t, id, response) => {
      this.responses.push({ topic: t, id, response });
      return Promise.resolve();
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

describe('refused methods', () => {
  it.each([
    ['eth_sign', 'eth_sign_refused'],
    ['eth_signTypedData', 'old_typed_data_refused'],
    ['eth_signTypedData_v3', 'old_typed_data_refused'],
    ['eth_signTypedData_v4', 'old_typed_data_refused'],
    ['eth_signTransaction', 'method_unsupported'],
    ['wallet_sendCalls', 'method_unsupported'],
    ['wallet_grantPermissions', 'method_unsupported'],
    ['anything_else', 'method_unsupported'],
  ])('refuses %s with 4200 and the %s sheet', async (method, code) => {
    const h = new Harness();
    await h.send({ method, params: [account, '{}'] });
    expect(h.last()).toEqual({ error: { code: 4200, message: 'Method not supported' } });
    expect(h.refusals).toEqual([{ code, method, domain: 'app.example.org' }]);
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
        chainId: 11155111,
        transaction: tx,
      },
    ]);
    expect(h.last()).toEqual({ result: '0xhash' });
  });

  it('answers 4001 when the user rejects', async () => {
    const h = new Harness();
    h.signingOutcome = Promise.resolve({ status: 'rejected' });
    await h.send({ method: 'eth_sendTransaction', params: [tx] });
    expect(h.last()).toEqual({ error: { code: 4001, message: 'User rejected the request' } });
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
        chainId: 11155111,
        messageHex: '48656c6c6f',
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
      { kind: 'listed', domain: 'app.example.org', symbol: 'USDC', address: token, decimals: 6 },
    ]);
    expect(h.added).toEqual([{ chainId: 11155111, address: token, hidden: false }]);
    expect(h.last()).toEqual({ result: true });
  });

  it('flags a listed token whose symbol differs from the dapp and uses the list name', async () => {
    const h = new Harness();
    await h.send({ method: 'wallet_watchAsset', params: params('USDT') });
    expect(h.watchPrompts[0]).toEqual({
      kind: 'symbol_mismatch',
      domain: 'app.example.org',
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

  it('stops handling requests once closed', async () => {
    const h = new Harness();
    h.coordinator.close();
    h.coordinator.handle(h.request({ method: 'eth_sendTransaction', params: [tx] }));
    await settle();
    expect(h.txCalls).toHaveLength(0);
    expect(h.responses).toHaveLength(0);
  });
});

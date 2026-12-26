import { walletIdOf } from '../../test/fakes/wallets';
import type { SendTransactionInput, SigningOutcome } from '../signing/types';
import { PhishingList } from './phishing';
import {
  RequestCoordinator,
  type RequestPresenter,
  type RpcResponse,
  type SessionRequest,
  type SessionView,
  type ToastCode,
} from './requests';

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
const topic = 'topic-a';
const session: SessionView = {
  topic,
  domain: 'app.example.org',
  account,
  walletId: walletIdOf(1),
  chains: [11155111],
  verified: true,
  verifiedHost: 'app.example.org',
  claimedHost: 'app.example.org',
};
const tx = { from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' };

type Gate = (outcome: SigningOutcome) => void;

function build() {
  const responses: { id: number; response: RpcResponse }[] = [];
  const toasts: ToastCode[] = [];
  const calls: SendTransactionInput[] = [];
  const gates: Gate[] = [];
  const presenter: RequestPresenter = {
    showRefusal: () => Promise.resolve(),
    confirmWatchAsset: () => Promise.resolve('cancel'),
    toast: (code) => {
      toasts.push(code);
    },
  };
  const coordinator = new RequestCoordinator({
    signerFor: () => Promise.resolve(walletIdOf(1)),
    nowSeconds: () => 1_000,
    nowMs: () => Date.now(),
    sessions: { get: () => session, switchChain: () => Promise.resolve() },
    network: () => ({ mode: 'testnet', enabledChainIds: new Set([11155111]) }),
    phishing: () =>
      PhishingList.fromSnapshot({ block: [], allow: [], cursor: '1', sourceUpdatedAt: 999 }),
    endSession: () => Promise.resolve(),
    respond: (_topic, id, response) => {
      responses.push({ id, response });
      return Promise.resolve();
    },
    signing: {
      sendTransaction: (input) => {
        calls.push(input);
        return new Promise<SigningOutcome>((resolve) => {
          gates.push(resolve);
        });
      },
      signPersonalMessage: () => Promise.resolve({ status: 'rejected' }),
      signTypedData: () => Promise.resolve({ status: 'rejected' }),
    },
    presenter,
    tokens: {
      onChainInfo: () => Promise.resolve(null),
      listedToken: () => Promise.resolve(null),
      add: () => Promise.resolve(),
    },
  });
  const send = (id: number, more: Partial<SessionRequest> = {}): void => {
    const request: SessionRequest = {
      topic,
      id,
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [tx],
      ...more,
    };
    coordinator.handle(request);
  };
  return { coordinator, responses, toasts, calls, gates, send };
}

async function flush(): Promise<void> {
  for (let index = 0; index < 30; index += 1) await Promise.resolve();
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('a request stuck before the signing sheet', () => {
  it('lists the request as waiting while it reads the chain', async () => {
    const h = build();
    h.send(1);
    await flush();
    expect(h.coordinator.waiting()).toEqual([
      { topic, id: 1, domain: 'app.example.org', chainId: 11155111, startedAtMs: Date.now() },
    ]);
  });

  it('refuses it to the app after 30 seconds and moves on to the next one', async () => {
    const h = build();
    h.send(1);
    h.send(2);
    await flush();
    expect(h.calls).toHaveLength(1);
    jest.advanceTimersByTime(29_999);
    await flush();
    expect(h.responses).toEqual([]);
    jest.advanceTimersByTime(1);
    await flush();
    expect(h.responses).toEqual([
      { id: 1, response: { error: { code: 5000, message: 'Request timed out' } } },
    ]);
    expect(h.toasts).toContain('request_timed_out');
    expect(h.calls).toHaveLength(2);
    expect(h.coordinator.waiting().map((item) => item.id)).toEqual([2]);
  });

  it('never answers the timed out request a second time when its read finally returns', async () => {
    const h = build();
    h.send(1);
    await flush();
    jest.advanceTimersByTime(30_000);
    await flush();
    h.gates[0]?.({ status: 'signed', result: '0xhash' });
    await flush();
    expect(h.responses).toHaveLength(1);
  });

  it('hands the service an aborted signal so a late signature is dropped', async () => {
    const h = build();
    h.send(1);
    await flush();
    jest.advanceTimersByTime(30_000);
    await flush();
    expect(h.calls[0]?.signal?.aborted).toBe(true);
  });

  it('stops the clock once the sheet is up and lets the user take as long as they need', async () => {
    const h = build();
    h.send(1);
    await flush();
    h.calls[0]?.onSheet?.();
    expect(h.coordinator.waiting()).toEqual([]);
    jest.advanceTimersByTime(10 * 60_000);
    await flush();
    expect(h.responses).toEqual([]);
    h.gates[0]?.({ status: 'signed', result: '0xhash' });
    await flush();
    expect(h.responses).toEqual([{ id: 1, response: { result: '0xhash' } }]);
  });

  it('declines the request when the user chooses Decline and the next one proceeds', async () => {
    const h = build();
    h.send(1);
    h.send(2);
    await flush();
    h.coordinator.decline(topic, 1);
    await flush();
    expect(h.responses).toEqual([
      { id: 1, response: { error: { code: 4001, message: 'User rejected the request' } } },
    ]);
    expect(h.calls).toHaveLength(2);
  });

  it('tells listeners when a request starts and stops waiting', async () => {
    const h = build();
    const listener = jest.fn();
    h.coordinator.onWaitingChange(listener);
    h.send(1);
    await flush();
    const afterStart = listener.mock.calls.length;
    expect(afterStart).toBeGreaterThan(0);
    h.calls[0]?.onSheet?.();
    expect(listener.mock.calls.length).toBeGreaterThan(afterStart);
  });
});

describe('the queue cap', () => {
  it('refuses at once with a plain message when too many requests wait', async () => {
    const h = build();
    for (let id = 1; id <= 7; id += 1) h.send(id);
    await flush();
    const refused = h.responses.filter(
      (item) => 'error' in item.response && item.response.error.code === -32005,
    );
    expect(refused.length).toBeGreaterThan(0);
    expect(refused[0]?.response).toEqual({
      error: { code: -32005, message: 'Too many requests waiting' },
    });
  });
});

describe('how long the answer is still wanted', () => {
  // The service stops reading the chain again when too little of this is left.
  it.each([
    ['the wait before the sheet', {}, 30_000],
    ['the expiry, when the app gives up sooner', { expiryTimestamp: 1_010 }, 10_000],
    ['the wait before the sheet, when the app waits longer', { expiryTimestamp: 1_300 }, 30_000],
  ])('tells the service it ends with %s', async (_name, more, remaining) => {
    const h = build();
    h.send(1, more);
    await flush();
    expect(h.calls[0]?.answerByMs).toBe(Date.now() + remaining);
  });
});

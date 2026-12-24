import { chainById, type NetworkMode, type SupportedChain } from '../chains/chains';
import { isCapabilityError, isRateLimitError } from './capability';
import { EndpointPool } from './pool';
import type { ChainReader } from './reader';

export type ReaderPair = readonly [ChainReader, ChainReader];

/**
 * Which reads a pair serves. Foreground reads are the ones a person waits on, such as a
 * recipient check or a fee; background reads are the periodic sweeps that must never delay them.
 */
export type ReadLane = 'foreground' | 'background';

export interface ChainAccess {
  /** Two readers, at least one built-in, for reads that gate a signature. Null if fewer are live. */
  signingPair(chain: SupportedChain, lane?: ReadLane): ReaderPair | null;
  /** Up to `count` live readers for display reads, the user's own endpoint first. */
  display(chain: SupportedChain, count: number): readonly ChainReader[];
  /** The mainnet or testnet ENS registry chain's readers, two sources. */
  ensPair(mode: NetworkMode): ReaderPair | null;
  allDown(chain: SupportedChain): boolean;
  /** Replaces the person's own endpoint per chain id; the pools take it up at once. */
  setUserUrls(urls: Readonly<Record<number, string>>): void;
  /** Which network an address says it is and its latest block, asked once and never kept as a reader. */
  probeChainId(chain: SupportedChain, url: string): Promise<{ chainId: number; block: bigint }>;
}

export interface ConnectivitySource {
  subscribe(listener: (online: boolean) => void): () => void;
}

export interface AccessOptions {
  makeReader: (chain: SupportedChain, url: string) => ChainReader;
  now: () => number;
  /**
   * Reports whether the device has a connection. A move from offline to online clears every
   * endpoint's rest, since failures during an outage say nothing about the endpoints.
   */
  connectivity?: ConnectivitySource;
  /** Endpoints that replace a chain's built-in ones, per chain id: a development build's local node. */
  builtInUrls?: Readonly<Record<number, readonly string[]>>;
  /** Pause before asking a rate-limited endpoint again; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

const registryChain: Readonly<Record<NetworkMode, number>> = { testnet: 11155111, mainnet: 1 };

// Some free gateways hold a limit for a few seconds; four pauses of 0.4 to 1.6 s wait it out.
const rateLimitRetries = 4;
// Public nodes start turning requests away above about six at once from one client.
const maxInFlight = 4;
const rateLimitPauseMs = 400;

/** Runs `call` again, after a short pause, while the endpoint only turned it away for its limits. */
async function withRetry<T>(
  call: () => Promise<T>,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= rateLimitRetries || !isRateLimitError(error)) throw error;
      await sleep(rateLimitPauseMs * (attempt + 1));
    }
  }
}

interface Gate {
  inFlight: number;
  waiting: { background: boolean; resolve: () => void }[];
}

const newGate = (): Gate => ({ inFlight: 0, waiting: [] });

// A background call starts only while no foreground call waits, so a person's read never queues
// behind more than the few sweep calls already on the wire.
function admits(gate: Gate, background: boolean): boolean {
  if (gate.inFlight >= maxInFlight) return false;
  return !background || !gate.waiting.some((waiter) => !waiter.background);
}

function take(gate: Gate): void {
  gate.inFlight += 1;
}

/** Lets waiting calls in, foreground ones first, while the node has room for them. */
function release(gate: Gate): void {
  gate.inFlight -= 1;
  for (const wantBackground of [false, true]) {
    for (;;) {
      const at = gate.waiting.findIndex((waiter) => waiter.background === wantBackground);
      const next = gate.waiting[at];
      if (next === undefined || !admits(gate, wantBackground)) break;
      gate.waiting.splice(at, 1);
      take(gate);
      next.resolve();
    }
  }
}

/** Reports each call's outcome to the pool so a failing endpoint is rested. */
function monitored(
  reader: ChainReader,
  pool: EndpointPool,
  sleep: (ms: number) => Promise<void>,
  gate: Gate,
  background: boolean,
): ChainReader {
  const url = reader.url;
  async function limited<T>(call: () => Promise<T>): Promise<T> {
    const queued = gate.waiting.some((waiter) => waiter.background === background);
    if (!queued && admits(gate, background)) take(gate);
    else await new Promise<void>((resolve) => gate.waiting.push({ background, resolve }));
    try {
      return await call();
    } finally {
      release(gate);
    }
  }
  async function track<T>(call: () => Promise<T>): Promise<T> {
    let rests = 0;
    const sent = () => {
      rests = pool.restsOf(url);
      return call();
    };
    try {
      const value = await withRetry(() => limited(sent), sleep);
      // An answer to a call sent before the endpoint was rested does not lift the rest.
      if (pool.restsOf(url) === rests) pool.recordSuccess(url);
      return value;
    } catch (error) {
      // An endpoint that does not serve this method is healthy; resting it would starve the pair.
      if (isRateLimitError(error)) pool.rest(url);
      else if (!isCapabilityError(error)) pool.recordFailure(url);
      throw error;
    }
  }
  return {
    url,
    chainId: () => track(() => reader.chainId()),
    head: () => track(() => reader.head()),
    blockTime: (block) => track(() => reader.blockTime(block)),
    balance: (address, block) => track(() => reader.balance(address, block)),
    transactionCount: (address, tag) => track(() => reader.transactionCount(address, tag)),
    code: (address) => track(() => reader.code(address)),
    codeAt: (address, block) => track(() => reader.codeAt(address, block)),
    priorityFee: () => track(() => reader.priorityFee()),
    l1Fee: (tx) => track(() => reader.l1Fee(tx)),
    tokenBalances: (owner, tokens, block) =>
      track(() => reader.tokenBalances(owner, tokens, block)),
    tokenMetadata: (token) => track(() => reader.tokenMetadata(token)),
    ensAddress: (name, coinType) => track(() => reader.ensAddress(name, coinType)),
    transferLogs: (account, from, to) => track(() => reader.transferLogs(account, from, to)),
    queueLogs: (delay, from, to) => track(() => reader.queueLogs(delay, from, to)),
    moduleExecutions: (safe, module, from, to) =>
      track(() => reader.moduleExecutions(safe, module, from, to)),
    transactionCall: (hash) => track(() => reader.transactionCall(hash)),
    transaction: (hash) => track(() => reader.transaction(hash)),
    receipt: (hash) => track(() => reader.receipt(hash)),
    call: (to, data) => track(() => reader.call(to, data)),
    storageAt: (address, slot) => track(() => reader.storageAt(address, slot)),
    feeHistory: (blocks, percentile) => track(() => reader.feeHistory(blocks, percentile)),
    // A revert or a rejected broadcast is an answer, not a sign the endpoint is unhealthy, but
    // an estimate turned away for the node's limits is asked again like any other read.
    estimateGas: async (call) => {
      try {
        return await withRetry(() => limited(() => reader.estimateGas(call)), sleep);
      } catch (error) {
        if (isRateLimitError(error)) pool.rest(url);
        throw error;
      }
    },
    broadcast: (raw) => reader.broadcast(raw),
  };
}

export function createChainAccess(options: AccessOptions): ChainAccess {
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pools = new Map<number, EndpointPool>();
  const readers = new Map<string, ChainReader>();
  // One reader and one gate per node, shared by both lanes, since the node's limit is per client.
  const nodes = new Map<string, { reader: ChainReader; gate: Gate }>();
  let userUrls: Readonly<Record<number, string>> = {};
  let online = true;
  options.connectivity?.subscribe((next) => {
    const returned = !online && next;
    online = next;
    if (returned)
      pools.forEach((pool) => {
        pool.resetBackoff();
      });
  });

  function userUrlsOf(chainId: number): string[] {
    const url = userUrls[chainId];
    return url === undefined ? [] : [url];
  }

  function poolFor(chain: SupportedChain): EndpointPool {
    let pool = pools.get(chain.id);
    if (pool === undefined) {
      pool = new EndpointPool(options.builtInUrls?.[chain.id] ?? chain.rpcUrls, {
        now: options.now,
        userUrls: userUrlsOf(chain.id),
      });
      pools.set(chain.id, pool);
    }
    return pool;
  }

  function readerFor(chain: SupportedChain, url: string, lane: ReadLane): ChainReader {
    const node = `${String(chain.id)}|${url}`;
    const key = `${node}|${lane}`;
    let reader = readers.get(key);
    if (reader === undefined) {
      let shared = nodes.get(node);
      if (shared === undefined) {
        shared = { reader: options.makeReader(chain, url), gate: newGate() };
        nodes.set(node, shared);
      }
      reader = monitored(shared.reader, poolFor(chain), sleep, shared.gate, lane === 'background');
      readers.set(key, reader);
    }
    return reader;
  }

  function signingPair(chain: SupportedChain, lane: ReadLane = 'foreground'): ReaderPair | null {
    const [first, second] = poolFor(chain).pickForSigning();
    if (first === undefined || second === undefined) return null;
    return [readerFor(chain, first, lane), readerFor(chain, second, lane)];
  }

  return {
    signingPair,
    display: (chain, count) =>
      poolFor(chain)
        .pick(count)
        .map((url) => readerFor(chain, url, 'foreground')),
    ensPair: (mode) => signingPair(chainById(registryChain[mode])),
    allDown: (chain) => poolFor(chain).allDown(),
    setUserUrls(next) {
      userUrls = next;
      pools.forEach((pool, chainId) => {
        pool.setUser(userUrlsOf(chainId));
      });
    },
    probeChainId: async (chain, url) => {
      const reader = options.makeReader(chain, url);
      const chainId = await reader.chainId();
      return { chainId, block: (await reader.head()).number };
    },
  };
}

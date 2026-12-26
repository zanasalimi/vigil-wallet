import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  keccak256,
  parseAbi,
} from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import { createStore } from '../store/store';
import { emptyPersona, type PersonaData } from '../store/persona';
import {
  createApprovalsController,
  type ApprovalsControllerDeps,
  type ScanTimer,
} from './controller';
import type { ApprovalsResult } from './request';
import type { ApprovalsPage, ApprovalRecord } from './types';

const chain = chainById(11155111);
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const router = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const second = '0x2222222222222222222222222222222222222222';
const now = 1_800_000_000_000;
const gwei = 10n ** 9n;

const aggregate = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
]);

function record(overrides: Partial<ApprovalRecord> = {}): ApprovalRecord {
  return {
    token: usdc,
    spender: router,
    standard: 'erc20',
    amount: 1n,
    tokenId: null,
    blockNumber: 10n,
    approvedAtMs: now - 86_400_000,
    ...overrides,
  };
}

function page(overrides: Partial<ApprovalsPage> = {}): ApprovalsPage {
  return {
    approvals: [record()],
    risk: [{ spender: router, level: 'caution', kind: 'contract', reasons: ['spender_unknown'] }],
    toBlock: 100n,
    headBlock: 100n,
    hasMore: false,
    riskComplete: true,
    ...overrides,
  };
}

/** What the chain says the allowance is, by spender. */
function chainReader(
  allowances: Record<string, bigint> | Map<string, bigint>,
  extra: Partial<ChainReader> = {},
) {
  return fakeReader('a', {
    head: () => Promise.resolve({ number: 150n, timestamp: 1n, baseFeePerGas: gwei }),
    tokenMetadata: () => Promise.resolve({ symbol: 'USDC', name: 'USD Coin', decimals: 6 }),
    receipt: () => Promise.resolve(null),
    call: (_to, data) => {
      const [calls] = decodeFunctionData({ abi: aggregate, data }).args;
      return Promise.resolve(
        encodeFunctionResult({
          abi: aggregate,
          functionName: 'aggregate3',
          result: calls.map((entry) => {
            // The spender is the last argument of `allowance(owner, spender)`.
            const spender = `0x${entry.callData.slice(-40)}`.toLowerCase();
            const amount =
              (allowances instanceof Map ? allowances.get(spender) : allowances[spender]) ?? 0n;
            return {
              success: true,
              returnData: encodeAbiParameters([{ type: 'uint256' }], [amount]),
            };
          }),
        }),
      );
    },
    ...extra,
  });
}

function build(
  options: {
    pages?: Promise<ApprovalsResult>[];
    allowances?: Record<string, bigint>;
    reader?: ChainReader;
    persona?: PersonaData;
    chains?: () => ReturnType<ApprovalsControllerDeps['chains']>;
    limit?: ApprovalsControllerDeps['limit'];
    onScanned?: ApprovalsControllerDeps['onScanned'];
    store?: boolean;
    scanTimeout?: ApprovalsControllerDeps['scanTimeout'];
  } = {},
) {
  const queue = [...(options.pages ?? [Promise.resolve({ ok: true as const, page: page() })])];
  const queries: { fromBlock: bigint }[] = [];
  const sleeps: number[] = [];
  const persona = createStore(options.persona ?? emptyPersona);
  const reader =
    options.reader ?? chainReader(options.allowances ?? { [router.toLowerCase()]: 5_000_000n });
  const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02' }, [testAccount]);
  const deps: ApprovalsControllerDeps = {
    account: testAccount.address,
    walletId: testAccount.walletId,
    ...(options.store === undefined ? {} : { store: options.store }),
    chains: options.chains ?? (() => [chain]),
    access: accessWith([reader, reader]),
    fetchPage: (query) => {
      queries.push(query);
      return queue.shift() ?? Promise.resolve({ ok: false, reason: 'unavailable' });
    },
    persona,
    nowMs: () => now,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    revoke: {
      builder: {
        build: () => ({ to: usdc, data: '0x095ea7b3' }),
        invalidatePermits: () => null,
      },
      signer,
    },
    ...(options.scanTimeout === undefined ? {} : { scanTimeout: options.scanTimeout }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.onScanned === undefined ? {} : { onScanned: options.onScanned }),
  };
  return { controller: createApprovalsController(deps), queries, sleeps, persona, signer, reader };
}

const expiresAtOnce = (): ScanTimer => ({ expired: Promise.resolve(), cancel: () => undefined });

const view = (controller: ReturnType<typeof build>['controller']) =>
  controller.state.get().chains[0];

describe('approvals controller', () => {
  it('shows the amount from the chain, not the server, with the risk the server gave', async () => {
    const { controller } = build();
    await controller.load();
    const chainView = view(controller);
    expect(chainView?.status).toBe('ready');
    expect(chainView?.rows).toHaveLength(1);
    expect(chainView?.rows[0]).toMatchObject({
      amount: 5_000_000n,
      symbol: 'USDC',
      decimals: 6,
      confirmed: true,
      risk: { level: 'caution', badge: 'unverified' },
    });
  });

  it('flags a token that is not in the listed set, whatever symbol it claims', async () => {
    const reader = chainReader(
      { [router.toLowerCase()]: 5n, [second.toLowerCase()]: 5n },
      { tokenMetadata: () => Promise.resolve({ symbol: 'USDC', name: 'USD Coin', decimals: 6 }) },
    );
    const { controller } = build({
      reader,
      pages: [
        Promise.resolve({
          ok: true as const,
          page: page({
            approvals: [record(), record({ token: second, spender: second })],
            risk: [],
          }),
        }),
      ],
    });
    await controller.load();
    const rows = view(controller)?.rows ?? [];
    expect(rows.find((item) => item.token === usdc)?.tokenListed).toBe(true);
    expect(rows.find((item) => item.token === second)?.tokenListed).toBe(false);
  });

  it('lets the server only downgrade token_listed, never upgrade, and falls back when it is null', async () => {
    const reader = chainReader({ [router.toLowerCase()]: 5n, [second.toLowerCase()]: 5n });
    const { controller } = build({
      reader,
      pages: [
        Promise.resolve({
          ok: true as const,
          page: page({
            approvals: [
              record({ tokenListed: false }),
              record({ token: second, spender: second, tokenListed: true }),
            ],
            risk: [],
          }),
        }),
      ],
    });
    await controller.load();
    const rows = view(controller)?.rows ?? [];
    expect(rows.find((item) => item.token === usdc)?.tokenListed).toBe(false);
    expect(rows.find((item) => item.token === second)?.tokenListed).toBe(false);
  });

  it('reports that some spenders could not be checked while the page says so', async () => {
    const { controller } = build({
      pages: [Promise.resolve({ ok: true as const, page: page({ riskComplete: false }) })],
    });
    await controller.load();
    expect(view(controller)?.riskComplete).toBe(false);
  });

  it('drops a row the chain reads as zero', async () => {
    const { controller } = build({ allowances: {} });
    await controller.load();
    expect(view(controller)?.rows).toEqual([]);
    expect(view(controller)?.status).toBe('ready');
  });

  it('keeps a row whose read failed and says so', async () => {
    const reader = chainReader({}, { call: () => Promise.reject(new Error('down')) });
    const { controller } = build({ reader });
    await controller.load();
    expect(view(controller)?.rows[0]).toMatchObject({ confirmed: false, amount: null });
  });

  it('pages on has_more from the next block and reports backfilling meanwhile', async () => {
    const seen: string[] = [];
    const { controller, queries } = build({
      pages: [
        Promise.resolve({
          ok: true as const,
          page: page({ toBlock: 40n, hasMore: true, approvals: [record()] }),
        }),
        Promise.resolve({
          ok: true as const,
          page: page({
            toBlock: 100n,
            hasMore: false,
            approvals: [record({ spender: second })],
            risk: [],
          }),
        }),
      ],
      allowances: { [router.toLowerCase()]: 1n, [second.toLowerCase()]: 2n },
    });
    const stop = controller.state.subscribe(() => {
      const status = view(controller)?.status;
      if (status !== undefined && seen.at(-1) !== status) seen.push(status);
    });
    await controller.load();
    stop();
    expect(queries.map((query) => query.fromBlock)).toEqual([0n, 41n]);
    expect(seen).toContain('backfilling');
    expect(view(controller)?.status).toBe('ready');
    expect(view(controller)?.rows).toHaveLength(2);
  });

  it('stops paging when a page makes no progress', async () => {
    const stuck = () =>
      Promise.resolve({ ok: true as const, page: page({ toBlock: 0n, hasMore: true }) });
    const { controller, queries } = build({ pages: [stuck(), stuck(), stuck()] });
    await controller.load();
    expect(queries.length).toBeLessThanOrEqual(2);
  });

  it('keeps the cache and says the backend is unavailable', async () => {
    const first = build();
    await first.controller.load();
    const saved = first.persona.get();
    const next = build({
      pages: [Promise.resolve({ ok: false as const, reason: 'unavailable' as const })],
      persona: saved,
    });
    await next.controller.load();
    expect(view(next.controller)).toMatchObject({ status: 'unavailable', cached: true });
    expect(view(next.controller)?.rows).toHaveLength(1);
    expect(next.queries[0]?.fromBlock).toBe(101n);
  });

  it('with no cache and no backend there is nothing to show but the error', async () => {
    const { controller } = build({
      pages: [Promise.resolve({ ok: false as const, reason: 'unavailable' as const })],
    });
    await controller.load();
    expect(view(controller)).toMatchObject({ status: 'unavailable', rows: [] });
  });

  it('stops asking a backend that has failed twice with nothing answered, and marks the rest unavailable', async () => {
    const networks = [11155111, 84532, 421614, 11155420, 80002].map((id) => chainById(id));
    const { controller, queries } = build({
      chains: () => networks,
      pages: [],
    });
    await controller.load();
    expect(queries.length).toBeLessThanOrEqual(2);
    const states = controller.state.get().chains;
    expect(states).toHaveLength(5);
    expect(states.every((entry) => entry.status === 'unavailable')).toBe(true);
  });

  it('asks for the same page again after a rate limit and ends ready', async () => {
    const limited = { ok: false as const, reason: 'rate-limited' as const };
    const { controller, queries, sleeps } = build({
      pages: [
        Promise.resolve(limited),
        Promise.resolve(limited),
        Promise.resolve({ ok: true as const, page: page() }),
      ],
    });
    await controller.load();
    expect(view(controller)?.status).toBe('ready');
    expect(queries.map((query) => query.fromBlock)).toEqual([0n, 0n, 0n]);
    expect(sleeps).toEqual([2000, 4000]);
  });

  it('gives up as unavailable after five rate-limited tries, backing off to the cap', async () => {
    const limited = { ok: false as const, reason: 'rate-limited' as const };
    const { controller, queries, sleeps } = build({
      pages: Array.from({ length: 10 }, () => Promise.resolve(limited)),
    });
    await controller.load();
    expect(view(controller)?.status).toBe('unavailable');
    expect(queries).toHaveLength(5);
    expect(sleeps).toEqual([2000, 4000, 8000, 16_000]);
  });

  it('retries a padding scan exactly like a stored one', async () => {
    const limited = { ok: false as const, reason: 'rate-limited' as const };
    const run = async (store: boolean) => {
      const built = build({
        store,
        pages: [Promise.resolve(limited), Promise.resolve({ ok: true as const, page: page() })],
      });
      await built.controller.load();
      return {
        queries: built.queries.length,
        sleeps: built.sleeps,
        status: view(built.controller)?.status,
      };
    };
    expect(await run(false)).toEqual(await run(true));
    expect(await run(false)).toEqual({ queries: 2, sleeps: [2000], status: 'ready' });
  });

  it('does not retry other failures', async () => {
    const { controller, queries, sleeps } = build({
      pages: [Promise.resolve({ ok: false as const, reason: 'unavailable' as const })],
    });
    await controller.load();
    expect(queries).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('ends a scan whose backend never answers as unavailable, so the screen leaves its loading state', async () => {
    const never = new Promise<ApprovalsResult>(() => undefined);
    const { controller } = build({ pages: [never], scanTimeout: () => expiresAtOnce() });
    await controller.load();
    expect(view(controller)).toMatchObject({ status: 'unavailable', rows: [] });
  });

  it('lets a first scan run past the deadline while its pages keep arriving', async () => {
    const timers: (() => void)[] = [];
    let last: (result: ApprovalsResult) => void = () => undefined;
    const { controller } = build({
      pages: [
        Promise.resolve({ ok: true, page: page({ toBlock: 40n, hasMore: true }) }),
        new Promise<ApprovalsResult>((resolve) => {
          last = resolve;
        }),
      ],
      scanTimeout: () => {
        let fire: () => void = () => undefined;
        const expired = new Promise<void>((resolve) => {
          fire = resolve;
        });
        timers.push(fire);
        return { expired, cancel: () => undefined };
      },
    });
    const loading = controller.load();
    await new Promise((resolve) => setImmediate(resolve));
    timers[0]?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(view(controller)?.status).toBe('backfilling');
    last({ ok: true, page: page({ toBlock: 100n }) });
    await loading;
    expect(view(controller)?.status).toBe('ready');
  });

  it('keeps a timed-out scan from setting the status again when its answer comes late', async () => {
    let late: (result: ApprovalsResult) => void = () => undefined;
    const { controller } = build({
      pages: [
        new Promise<ApprovalsResult>((resolve) => {
          late = resolve;
        }),
        new Promise<ApprovalsResult>(() => undefined),
      ],
      scanTimeout: () => expiresAtOnce(),
    });
    await controller.load();
    late({ ok: true, page: page({ toBlock: 40n, hasMore: true }) });
    await new Promise((resolve) => setImmediate(resolve));
    expect(view(controller)?.status).toBe('unavailable');
  });

  it('ends a scan whose chain never answers as unavailable', async () => {
    const reader = fakeReader('a', { head: () => new Promise(() => undefined) });
    const { controller } = build({ reader, scanTimeout: () => expiresAtOnce() });
    await controller.load();
    expect(view(controller)?.status).toBe('unavailable');
  });

  it('treats two timeouts with no answer as a dead backend and gives up on the rest at once', async () => {
    const networks = [11155111, 84532, 421614, 11155420].map((id) => chainById(id));
    const never = () => new Promise<ApprovalsResult>(() => undefined);
    const { controller, queries } = build({
      chains: () => networks,
      pages: [never(), never(), never(), never()],
      scanTimeout: () => expiresAtOnce(),
    });
    await controller.load();
    expect(queries.length).toBeLessThanOrEqual(2);
    expect(controller.state.get().chains.every((entry) => entry.status === 'unavailable')).toBe(
      true,
    );
  });

  it('starts a fresh scan on retry after a timeout instead of waiting on the stuck one', async () => {
    const never = new Promise<ApprovalsResult>(() => undefined);
    let calls = 0;
    const { controller } = build({
      pages: [never, Promise.resolve({ ok: true, page: page() })],
      scanTimeout: () => {
        calls += 1;
        // The first deadline passes once the scan is waiting on the stuck page.
        return calls === 1
          ? {
              expired: new Promise<void>((resolve) => setImmediate(resolve)),
              cancel: () => undefined,
            }
          : { expired: new Promise<void>(() => undefined), cancel: () => undefined };
      },
    });
    await controller.load();
    expect(view(controller)?.status).toBe('unavailable');
    await controller.retry(chain.id);
    expect(view(controller)?.status).toBe('ready');
  });

  it('keeps scanning the other networks when only one of them fails', async () => {
    const networks = [11155111, 84532, 421614].map((id) => chainById(id));
    const { controller, queries } = build({
      chains: () => networks,
      pages: [
        Promise.resolve({ ok: false, reason: 'unavailable' }),
        Promise.resolve({ ok: true, page: page() }),
        Promise.resolve({ ok: true, page: page() }),
      ],
    });
    await controller.load();
    expect(queries).toHaveLength(3);
    expect(controller.state.get().chains.map((entry) => entry.status)).toEqual([
      'unavailable',
      'ready',
      'ready',
    ]);
  });

  it('calls an unreachable backend unavailable, not offline, when the chain answered', async () => {
    const { controller } = build({ pages: [Promise.resolve({ ok: false, reason: 'offline' })] });
    await controller.load();
    expect(view(controller)?.status).toBe('unavailable');
  });

  it('reports offline when the chain cannot be reached', async () => {
    const reader = fakeReader('a', { head: () => Promise.reject(new Error('offline')) });
    const { controller } = build({ reader });
    await controller.load();
    expect(view(controller)?.status).toBe('offline');
  });

  it('reads the whole history again once a week, keeping what it found meanwhile', async () => {
    const first = build();
    await first.controller.load();
    const saved = first.persona.get();
    const key = Object.keys(saved.approvals)[0] ?? '';
    const snapshot = saved.approvals[key];
    if (snapshot === undefined) throw new Error('no snapshot');
    const at = (sweptAtMs: number): PersonaData => ({
      ...saved,
      approvals: { [key]: { ...snapshot, sweptAtMs } },
    });
    const recent = build({ persona: at(now - 86_400_000) });
    await recent.controller.load();
    expect(recent.queries[0]?.fromBlock).toBe(101n);

    const due = build({
      persona: at(now - 8 * 86_400_000),
      pages: [Promise.resolve({ ok: false as const, reason: 'unavailable' as const })],
    });
    await due.controller.load();
    expect(due.queries[0]?.fromBlock).toBe(0n);
    expect(view(due.controller)?.rows).toHaveLength(1);
  });

  it('repairs a stored cursor that sits past the head once a full sweep finishes', async () => {
    const first = build();
    await first.controller.load();
    const saved = first.persona.get();
    const key = Object.keys(saved.approvals)[0] ?? '';
    const snapshot = saved.approvals[key];
    if (snapshot === undefined) throw new Error('no snapshot');
    const poisoned = { ...snapshot, toBlock: 2n ** 63n, sweptAtMs: now - 8 * 86_400_000 };
    const next = build({
      persona: { ...saved, approvals: { [key]: poisoned } },
      pages: [Promise.resolve({ ok: true as const, page: page({ toBlock: 100n }) })],
    });
    await next.controller.load();
    expect(next.queries[0]?.fromBlock).toBe(0n);
    expect(next.persona.get().approvals[key]?.toBlock).toBe(100n);
  });

  it('treats a stored history with no sweep time as due for one', async () => {
    const first = build();
    await first.controller.load();
    const saved = first.persona.get();
    const key = Object.keys(saved.approvals)[0] ?? '';
    const snapshot = saved.approvals[key];
    if (snapshot === undefined) throw new Error('no snapshot');
    const older = { ...snapshot };
    delete older.sweptAtMs;
    const next = build({ persona: { ...saved, approvals: { [key]: older } } });
    await next.controller.load();
    expect(next.queries[0]?.fromBlock).toBe(0n);
    expect(next.persona.get().approvals[key]?.sweptAtMs).toBe(now);
  });

  it('makes risk older than a week read Not checked', async () => {
    const first = build();
    await first.controller.load();
    const old = first.persona.get();
    const key = Object.keys(old.approvals)[0] ?? '';
    const snapshot = old.approvals[key];
    if (snapshot === undefined) throw new Error('no snapshot');
    const stale: PersonaData = {
      ...old,
      approvals: { [key]: { ...snapshot, atMs: now - 8 * 86_400_000 } },
    };
    const next = build({
      pages: [Promise.resolve({ ok: false as const, reason: 'unavailable' as const })],
      persona: stale,
    });
    await next.controller.load();
    expect(view(next.controller)?.rows[0]?.risk.badge).toBe('not_checked');
  });

  it('keeps at most 512 records in the stored slot', async () => {
    const many = Array.from({ length: 600 }, (_, index) =>
      record({ spender: `0x${(index + 1).toString(16).padStart(40, '0')}` }),
    );
    const allowances = Object.fromEntries(many.map((entry) => [entry.spender.toLowerCase(), 1n]));
    const { controller, persona } = build({
      pages: [Promise.resolve({ ok: true as const, page: page({ approvals: many, risk: [] }) })],
      allowances,
    });
    await controller.load();
    const stored = Object.values(persona.get().approvals)[0];
    expect(stored?.records).toHaveLength(512);
  });

  it('stores nothing for a wallet that is only watched, so no flag can match its approvals', async () => {
    const { controller, persona } = build({ store: false });
    await controller.load();
    expect(persona.get().approvals).toEqual({});
  });

  describe('revoke', () => {
    function receiptReader(
      status: 'success' | 'reverted' | null,
      allowances: Record<string, bigint> | Map<string, bigint>,
    ) {
      return chainReader(allowances, {
        receipt: () =>
          Promise.resolve(status === null ? null : { status, blockNumber: 101n, feePaid: 1n }),
        balance: () => Promise.resolve(10n ** 18n),
        transactionCount: () => Promise.resolve(3),
        priorityFee: () => Promise.resolve(gwei),
        estimateGas: () => Promise.resolve(40_000n),
        feeHistory: () => Promise.resolve({ nextBaseFee: gwei, tips: [gwei] }),
        broadcast: (raw) => Promise.resolve(keccak256(raw)),
      });
    }

    it('marks the row Revoking, then removes it once the chain confirms zero', async () => {
      const live = new Map<string, bigint>([[router.toLowerCase(), 5n]]);
      const reader = receiptReader('success', live);
      const { controller } = build({ reader });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      live.delete(router.toLowerCase());
      const seen: boolean[] = [];
      const stop = controller.state.subscribe(() => {
        seen.push(controller.state.get().revoking.has(row.key));
      });
      await controller.revoke(row);
      stop();
      expect(seen).toContain(true);
      expect(controller.state.get().revoking.size).toBe(0);
      expect(view(controller)?.rows).toEqual([]);
      expect(controller.state.get().notice).toMatchObject({ kind: 'revoked', symbol: 'USDC' });
    });

    it('restores the row and says it did not go through when the allowance is still there', async () => {
      const reader = receiptReader('success', { [router.toLowerCase()]: 5n });
      const { controller } = build({ reader });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      await controller.revoke(row);
      expect(view(controller)?.rows).toHaveLength(1);
      expect(controller.state.get().notice).toEqual({ kind: 'revoke-failed' });
    });

    it('restores the row when the transaction reverted', async () => {
      const reader = receiptReader('reverted', { [router.toLowerCase()]: 5n });
      const { controller } = build({ reader });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      await controller.revoke(row);
      expect(controller.state.get().notice).toEqual({ kind: 'revoke-failed' });
      expect(controller.state.get().revoking.size).toBe(0);
    });

    it('gives up on a transaction that never shows up and restores the row', async () => {
      const reader = receiptReader(null, { [router.toLowerCase()]: 5n });
      const { controller } = build({ reader });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      await controller.revoke(row);
      expect(controller.state.get().notice).toEqual({ kind: 'revoke-failed' });
    });

    it('does nothing for a second revoke of the same grant while one is pending', async () => {
      const reader = receiptReader('success', { [router.toLowerCase()]: 5n });
      const { controller, signer } = build({ reader });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      const first = controller.revoke(row);
      await controller.revoke(row);
      await first;
      expect(signer.requests).toHaveLength(1);
    });

    // A hostile server can list an "erc20" grant on an NFT collection. There `approve(spender,
    // 0)` approves the spender for token #0, so the only safe revoke is one for a grant the
    // chain itself reports as an allowance.
    it('never signs an allowance revoke the chain cannot read as an allowance', async () => {
      const base = receiptReader('success', {});
      const collection = fakeReader('n', {
        ...base,
        call: (_to, data) => {
          const [calls] = decodeFunctionData({ abi: aggregate, data }).args;
          return Promise.resolve(
            encodeFunctionResult({
              abi: aggregate,
              functionName: 'aggregate3',
              result: calls.map(() => ({ success: false, returnData: '0x' as const })),
            }),
          );
        },
      });
      const { controller, signer } = build({ reader: collection });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      expect(row.confirmed).toBe(false);
      expect(row.revocable).toBe(false);
      await controller.revoke(row);
      expect(signer.requests).toEqual([]);
      expect(controller.state.get().notice).toEqual({ kind: 'not-revocable' });
    });

    it('never signs an allowance revoke for a token that says it is an ERC-721', async () => {
      const base = receiptReader('success', { [router.toLowerCase()]: 5n });
      const collection = fakeReader('n', {
        ...base,
        call: (to, data) => {
          const [calls] = decodeFunctionData({ abi: aggregate, data }).args;
          const probe = calls.every((entry) => entry.callData.startsWith('0x01ffc9a7'));
          if (!probe) return base.call(to, data);
          return Promise.resolve(
            encodeFunctionResult({
              abi: aggregate,
              functionName: 'aggregate3',
              result: calls.map(() => ({
                success: true,
                returnData: encodeAbiParameters([{ type: 'bool' }], [true]),
              })),
            }),
          );
        },
      });
      const { controller, signer } = build({ reader: collection });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      expect(row.revocable).toBe(false);
      await controller.revoke(row);
      expect(signer.requests).toEqual([]);
    });

    it('signs a revoke for a row the chain confirmed as a live allowance', async () => {
      const { controller, signer } = build({
        reader: receiptReader('success', { [router.toLowerCase()]: 5n }),
      });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      expect(row.revocable).toBe(true);
      await controller.revoke(row);
      expect(signer.requests).toHaveLength(1);
    });

    it('names the shortfall when the balance cannot pay for the fee', async () => {
      const reader = receiptReader('success', { [router.toLowerCase()]: 5n });
      const poor = fakeReader('p', { ...reader, balance: () => Promise.resolve(10n) });
      const { controller, signer } = build({ reader: poor });
      await controller.load();
      const row = view(controller)?.rows[0];
      if (row === undefined) throw new Error('no row');
      await controller.revoke(row);
      expect(controller.state.get().notice).toMatchObject({ kind: 'short-of-fee' });
      expect(signer.requests).toEqual([]);
      expect(controller.state.get().revoking.size).toBe(0);
    });
  });
});

describe('scan report', () => {
  it("reports no earlier scan on a wallet's first scan, then what it held before", async () => {
    const seen: (readonly unknown[] | null)[] = [];
    const { controller } = build({
      onScanned: (_chain, previous) => {
        seen.push(previous);
      },
    });
    await controller.load();
    await controller.retry(1);
    expect(seen[0]).toBeNull();
    expect(seen[1]).not.toBeNull();
  });

  const other = '0x00000000000000000000000000000000000000a1';
  const unavailable = () => Promise.resolve({ ok: false as const, reason: 'unavailable' as const });

  async function savedWithoutSweep() {
    const first = build();
    await first.controller.load();
    const saved = first.persona.get();
    const key = Object.keys(saved.approvals)[0] ?? '';
    const snapshot = saved.approvals[key];
    if (snapshot === undefined) throw new Error('no snapshot');
    const older = { ...snapshot };
    delete older.sweptAtMs;
    return { ...saved, approvals: { [key]: older } };
  }

  const spenders = (list: readonly { spender: string }[] | null) =>
    list?.map((entry) => entry.spender.toLowerCase()) ?? null;

  it('still alerts on a new grant after a weekly read from the start failed', async () => {
    const seen: { previous: string[] | null; current: string[] }[] = [];
    const { controller } = build({
      persona: await savedWithoutSweep(),
      allowances: { [router.toLowerCase()]: 5_000_000n, [other]: 1n },
      pages: [
        unavailable(),
        Promise.resolve({
          ok: true as const,
          page: page({ toBlock: 150n, approvals: [record({ spender: other, blockNumber: 120n })] }),
        }),
      ],
      onScanned: (_chain, previous, current) => {
        seen.push({ previous: spenders(previous), current: spenders(current) ?? [] });
      },
    });
    await controller.load();
    await controller.retry(chain.id);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.previous).toEqual([router.toLowerCase()]);
    expect(seen[0]?.current).toContain(other);
  });

  it('alerts on what an interrupted read from the start found, once a later scan completes', async () => {
    const seen: (string[] | null)[] = [];
    const { controller } = build({
      persona: await savedWithoutSweep(),
      allowances: { [router.toLowerCase()]: 5_000_000n, [other]: 1n },
      pages: [
        Promise.resolve({
          ok: true as const,
          page: page({
            toBlock: 50n,
            hasMore: true,
            approvals: [record({ spender: other, blockNumber: 40n })],
          }),
        }),
        unavailable(),
        Promise.resolve({ ok: true as const, page: page({ toBlock: 150n, approvals: [] }) }),
      ],
      onScanned: (_chain, previous) => {
        seen.push(spenders(previous));
      },
    });
    await controller.load();
    await controller.retry(chain.id);
    expect(seen).toEqual([[router.toLowerCase()]]);
  });

  it('still alerts on a gap row an interrupted read found after the app restarts', async () => {
    const first = build({
      persona: await savedWithoutSweep(),
      allowances: { [router.toLowerCase()]: 5_000_000n, [other]: 1n },
      pages: [
        Promise.resolve({
          ok: true as const,
          page: page({
            toBlock: 50n,
            hasMore: true,
            approvals: [record({ spender: other, blockNumber: 40n })],
          }),
        }),
        unavailable(),
      ],
    });
    await first.controller.load();

    const seen: { previous: string[] | null; current: string[] }[] = [];
    const restarted = build({
      persona: first.persona.get(),
      allowances: { [router.toLowerCase()]: 5_000_000n, [other]: 1n },
      pages: [Promise.resolve({ ok: true as const, page: page({ toBlock: 150n, approvals: [] }) })],
      onScanned: (_chain, previous, current) => {
        seen.push({ previous: spenders(previous), current: spenders(current) ?? [] });
      },
    });
    await restarted.controller.load();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.previous).toEqual([router.toLowerCase()]);
    expect(seen[0]?.current).toContain(other);
  });

  it('keeps the saved cursor when a read from the start stops early', async () => {
    const { controller, persona } = build({
      persona: await savedWithoutSweep(),
      pages: [
        Promise.resolve({ ok: true as const, page: page({ toBlock: 50n, hasMore: true }) }),
        unavailable(),
      ],
    });
    await controller.load();
    const stored = Object.values(persona.get().approvals)[0];
    expect(stored?.toBlock).toBe(100n);
    expect(stored?.sweptAtMs).toBeUndefined();
  });

  it('reports only the token allowances, with their amounts', async () => {
    const reports: { token: string; amount: bigint }[][] = [];
    const { controller } = build({
      onScanned: (_chain, _previous, current) => {
        reports.push(current.map(({ token, amount }) => ({ token, amount })));
      },
    });
    await controller.load();
    expect(reports[0]?.every((entry) => entry.amount >= 0n)).toBe(true);
    expect(reports[0]?.length).toBeGreaterThan(0);
  });
});

describe('limit', () => {
  const builder = { build: () => ({ to: usdc as `0x${string}`, data: '0x095ea7b3' as const }) };

  it('sends the capped approval and says what it was limited to', async () => {
    const reader = chainReader(
      { [router.toLowerCase()]: 5_000_000n },
      {
        balance: () => Promise.resolve(10n ** 18n),
        transactionCount: () => Promise.resolve(3),
        priorityFee: () => Promise.resolve(gwei),
        estimateGas: () => Promise.resolve(40_000n),
        feeHistory: () => Promise.resolve({ nextBaseFee: gwei, tips: [gwei] }),
        broadcast: (raw) => Promise.resolve(keccak256(raw)),
      },
    );
    const { controller, signer, persona } = build({ limit: builder, reader });
    await controller.load();
    const row = view(controller)?.rows[0];
    if (row === undefined) throw new Error('no row');
    await controller.limit(row, 500_000_000n);
    expect(signer.requests).toHaveLength(1);
    expect(controller.state.get().notice).toMatchObject({
      kind: 'limited',
      symbol: 'USDC',
      amount: 500_000_000n,
    });
    expect(persona.get().approvalLog[0]).toMatchObject({ amount: 500_000_000n, limited: true });
    expect(controller.state.get().revoking.size).toBe(0);
  });

  it('says it could not when the app has no way to build the call, and signs nothing', async () => {
    const { controller, signer } = build();
    await controller.load();
    const row = view(controller)?.rows[0];
    if (row === undefined) throw new Error('no row');
    await controller.limit(row, 5n);
    expect(signer.requests).toEqual([]);
    expect(controller.state.get().notice).toEqual({ kind: 'limit-failed' });
  });
});

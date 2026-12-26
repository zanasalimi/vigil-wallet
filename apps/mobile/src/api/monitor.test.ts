import { createStore } from '../store/store';
import { createBackendMonitor, type BackendStatus } from './monitor';
import type { Send, SignedResult } from './signedRequest';

const verified: SignedResult = {
  ok: true,
  body: new Uint8Array(),
  envelope: new Uint8Array(),
  requestHash: new Uint8Array(),
};
const failed = (reason: Extract<SignedResult, { ok: false }>['reason']): SignedResult => ({
  ok: false,
  reason,
});

function setup(results: SignedResult[]) {
  const clock = { now: 1_000_000 };
  const status = createStore<BackendStatus>({ available: true });
  const monitor = createBackendMonitor({ status, nowMs: () => clock.now });
  const queue = [...results];
  const send: Send = () => Promise.resolve(queue.shift() ?? verified);
  return { clock, status, monitored: monitor.wrap(send), monitor };
}

const get = { method: 'GET', path: '/v1/prices' } as const;
const simulate = { method: 'POST', path: '/v1/simulate', body: '{}' } as const;

describe('backend monitor', () => {
  it.each(['unverified', 'unavailable'] as const)(
    'marks the backend unavailable on %s',
    async (reason) => {
      const { status, monitored } = setup([failed(reason)]);
      await monitored(get);
      expect(status.get().available).toBe(false);
    },
  );

  it.each(['/v1/approvals', '/v1/vaults/queue'] as const)(
    'keeps the backend available when %s cannot reach one network',
    async (path) => {
      const { status, monitored } = setup([failed('unavailable')]);
      await monitored({ method: 'POST', path, body: '{}' });
      expect(status.get().available).toBe(true);
    },
  );

  it('still marks the backend unavailable when a per-network read fails to verify', async () => {
    const { status, monitored } = setup([failed('unverified')]);
    await monitored({ method: 'POST', path: '/v1/approvals', body: '{}' });
    expect(status.get().available).toBe(false);
  });

  it.each(['offline', 'rate-limited', 'rejected', 'gone', 'timeout'] as const)(
    'does not blame the backend for %s on a read',
    async (reason) => {
      const { status, monitored } = setup([failed(reason)]);
      await monitored(get);
      expect(status.get().available).toBe(true);
    },
  );

  it('restores availability after one verified response', async () => {
    const { status, monitored } = setup([failed('unverified'), verified]);
    await monitored(get);
    await monitored(get);
    expect(status.get().available).toBe(true);
  });

  it('marks unavailable after two simulation timeouts within five minutes', async () => {
    const { clock, status, monitored } = setup([failed('timeout'), failed('timeout')]);
    await monitored(simulate);
    expect(status.get().available).toBe(true);
    clock.now += 4 * 60_000;
    await monitored(simulate);
    expect(status.get().available).toBe(false);
  });

  it('forgets a simulation timeout older than five minutes', async () => {
    const { clock, status, monitored } = setup([failed('timeout'), failed('timeout')]);
    await monitored(simulate);
    clock.now += 5 * 60_000 + 1;
    await monitored(simulate);
    expect(status.get().available).toBe(true);
  });

  it('counts only timeouts since the last verified response', async () => {
    const { status, monitored } = setup([failed('timeout'), verified, failed('timeout')]);
    await monitored(simulate);
    await monitored(simulate);
    await monitored(simulate);
    expect(status.get().available).toBe(true);
  });

  it('remembers a verified answer for thirty seconds', async () => {
    const { clock, monitored, monitor } = setup([verified]);
    expect(monitor.answeredRecently()).toBe(false);
    await monitored(get);
    expect(monitor.answeredRecently()).toBe(true);
    clock.now += 30_001;
    expect(monitor.answeredRecently()).toBe(false);
  });

  it('passes every result through unchanged', async () => {
    const { monitored } = setup([failed('unverified')]);
    expect(await monitored(get)).toEqual({ ok: false, reason: 'unverified' });
  });

  it('marks unavailable when the health check fails and leaves it on success', () => {
    const { status, monitor } = setup([]);
    monitor.healthChecked('ok');
    expect(status.get().available).toBe(true);
    monitor.healthChecked('fail');
    expect(status.get().available).toBe(false);
    monitor.healthChecked('ok');
    expect(status.get().available).toBe(false);
  });
});

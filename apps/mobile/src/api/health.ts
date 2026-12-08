import type { FetchResponse } from './signedRequest';

export type HealthResult = { kind: 'ok'; latencyMs: number } | { kind: 'fail' } | { kind: 'error' };

const healthTimeoutMs = 3000;

/**
 * `GET /health`: unversioned, unsigned and without protection headers. Its answer only
 * drives a banner and the "Test connection" row, never a trust decision.
 */
export async function checkHealth(deps: {
  origin: string;
  fetch: (url: string, init: RequestInit) => Promise<FetchResponse>;
  nowMs: () => number;
}): Promise<HealthResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, healthTimeoutMs);
  const started = deps.nowMs();
  try {
    const response = await deps.fetch(`${deps.origin}/health`, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
    });
    const text = new TextDecoder().decode(await response.arrayBuffer());
    const status = ((): unknown => {
      try {
        return (JSON.parse(text) as { status?: unknown } | null)?.status;
      } catch {
        return undefined;
      }
    })();
    if (response.status === 200 && status === 'ok') {
      return { kind: 'ok', latencyMs: deps.nowMs() - started };
    }
    if (response.status === 503 && status === 'fail') return { kind: 'fail' };
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One round of the 60 second poll. A health check that passes while the backend is marked
 * unavailable is followed by a signed request, because only a verified response restores
 * trust.
 */
export async function probeBackend(deps: {
  health: () => Promise<HealthResult>;
  confirm: () => Promise<unknown>;
  report: (result: 'ok' | 'fail') => void;
  unavailable: boolean;
}): Promise<void> {
  const result = await deps.health();
  if (result.kind !== 'ok') {
    deps.report('fail');
    return;
  }
  deps.report('ok');
  if (deps.unavailable) await deps.confirm();
}

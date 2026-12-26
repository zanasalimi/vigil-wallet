import type { VerdictResult } from '../api/simulate';
import type { SigningVerdict } from '../signing/signer';
import { checkOutcome, checkSend, sourceCount, type CheckDeps, type SendChecks } from './checks';

const verdict: SigningVerdict = { envelope: 'e30=', requestHash: 'abcd', minBlock: '100' };
const query = {
  chainId: 11155111,
  from: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  unsignedTransaction: '0x02' as const,
  headBlock: 164n,
};

function deps(overrides: Partial<CheckDeps> = {}): CheckDeps {
  return { ...overrides };
}

describe('checkSend', () => {
  it('asks the backend about the exact bytes', async () => {
    const asked: unknown[] = [];
    const result = await checkSend(
      deps({
        verdict: (q) => {
          asked.push(q);
          return Promise.resolve({ ok: true, verdict, implementations: [] });
        },
      }),
      query,
    );
    expect(asked).toEqual([query]);
    expect(result.verdict).toEqual({ ok: true, verdict, implementations: [] });
  });

  it('treats a request that throws like a backend that gave nothing', async () => {
    const result = await checkSend(
      deps({ verdict: () => Promise.reject(new Error('boom')) }),
      query,
    );
    expect(result.verdict).toBeNull();
  });

  it('has no verdict and no risk answers when no backend is configured', async () => {
    expect(await checkSend(deps(), query)).toEqual({ verdict: null, riskVerdicts: [] });
  });
});

describe('sourceCount', () => {
  it('counts the services the check will ask', () => {
    expect(sourceCount(deps())).toBe(0);
    expect(
      sourceCount(deps({ verdict: () => Promise.resolve({ ok: false, reason: 'timeout' }) })),
    ).toBe(1);
    expect(
      sourceCount(
        deps({
          verdict: () => Promise.resolve({ ok: false, reason: 'timeout' }),
          risk: () => Promise.resolve({ ok: false, reason: 'timeout' }),
        }),
      ),
    ).toBe(2);
  });
});

describe('checkOutcome', () => {
  const answered: VerdictResult = { ok: true, verdict, implementations: [] };
  const clean: SendChecks = { verdict: answered, riskVerdicts: [] };

  it('is safe only when the simulation answered and nothing is flagged', () => {
    expect(checkOutcome(clean, [])).toBe('safe');
  });

  it('asks for care when the app raised a caution, however good the simulation looked', () => {
    expect(checkOutcome(clean, ['address_lookalike'])).toBe('caution');
  });

  it('never makes signing easier when the simulation did not answer', () => {
    expect(checkOutcome({ verdict: null, riskVerdicts: [] }, [])).toBe('unavailable');
    expect(checkOutcome({ verdict: { ok: false, reason: 'timeout' }, riskVerdicts: [] }, [])).toBe(
      'unavailable',
    );
  });
});

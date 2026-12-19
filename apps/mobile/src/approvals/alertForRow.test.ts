import type { Alert } from '../alerts/types';
import { alertForRow } from './alertForRow';
import type { ApprovalRow } from './rows';

const spender = '0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE' as const;

const row = {
  chainId: 8453,
  spender,
} as unknown as ApprovalRow;

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    key: 'a',
    kind: 'contract_hacked',
    level: 'red',
    chainId: 8453,
    address: spender,
    role: 'spender',
    nonce: '',
    flagId: '1',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 0,
    lastSeenMs: 0,
    handledAtMs: null,
    expectedUntilMs: null,
    ...overrides,
  };
}

describe('alertForRow', () => {
  it('finds the open alert about the same app on the same network, in any address case', () => {
    const lower = spender.toLowerCase() as typeof spender;
    expect(alertForRow(row, [alert({ address: lower })])?.key).toBe('a');
  });

  it('ignores another network, another app, a closed alert and a token alert', () => {
    expect(alertForRow(row, [alert({ chainId: 1 })])).toBeNull();
    expect(
      alertForRow(row, [alert({ address: '0x52908400098527886E0F7030069857D2E4169EE7' })]),
    ).toBeNull();
    expect(alertForRow(row, [alert({ state: 'acknowledged' })])).toBeNull();
    expect(alertForRow(row, [alert({ role: 'token' })])).toBeNull();
  });
});

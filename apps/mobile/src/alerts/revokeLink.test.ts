import type { SentRecord } from '../store/persona';
import { revokeLink } from './revokeLink';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const record = (overrides: Partial<SentRecord>): SentRecord => ({
  hash: '0x01',
  chainId: 11155111,
  from: '0x0000000000000000000000000000000000000001',
  to: spender,
  recipientName: null,
  token: null,
  amount: 0n,
  symbol: 'USDC',
  decimals: 0,
  nonce: 1,
  rawTransaction: '0x',
  sentAtMs: 1,
  kind: 'revoke',
  replaces: null,
  status: 'confirmed',
  feePaid: null,
  maxFeePerGas: 1n,
  maxPriorityFeePerGas: 1n,
  gasLimit: 1n,
  l1FeeBuffer: 0n,
  ...overrides,
});
const alert = { chainId: 11155111, address: spender };

describe('revokeLink', () => {
  it('links the newest revoke for this app on this network', () => {
    const link = revokeLink(
      [record({ hash: '0x01', sentAtMs: 1 }), record({ hash: '0x02', sentAtMs: 5 })],
      alert,
    );
    expect(link).toBe('https://sepolia.etherscan.io/tx/0x02');
  });

  it('ignores sends that are not revokes, other networks and other apps', () => {
    expect(
      revokeLink(
        [
          record({ kind: 'send' }),
          record({ chainId: 84532 }),
          record({ to: '0x0000000000000000000000000000000000000002' }),
        ],
        alert,
      ),
    ).toBeNull();
  });

  it('matches the app without regard to case', () => {
    const lower = record({ to: spender.toLowerCase() as typeof spender });
    expect(revokeLink([lower], alert)).not.toBeNull();
  });
});

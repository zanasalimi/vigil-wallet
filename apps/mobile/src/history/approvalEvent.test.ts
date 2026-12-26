import { approvalEventOf } from './approvalEvent';

const account = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x2222222222222222222222222222222222222222';
const hash = `0x${'a'.repeat(64)}`;
const note = {
  chainId: 11155111,
  token,
  spender,
  amount: 250_000_000n,
  symbol: 'USDC',
  decimals: 6,
  limited: true,
} as const;

describe('approvalEventOf', () => {
  it('keeps a grant pending under its transaction hash, with checksummed addresses', () => {
    const event = approvalEventOf(account, { ...note, outcome: 'granted', hash }, 5);
    expect(event).toMatchObject({
      id: hash,
      hash,
      status: 'pending',
      limited: true,
      amount: 250_000_000n,
      atMs: 5,
      from: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    });
  });

  it('settles a block at once with no hash, since nothing reached the network', () => {
    const event = approvalEventOf(account, { ...note, outcome: 'blocked', hash: null }, 7);
    expect(event.hash).toBeNull();
    expect(event.status).toBe('not-sent');
    expect(event.id).toContain('blocked:7');
  });

  it('drops a hash that is not hex rather than trust it', () => {
    expect(
      approvalEventOf(account, { ...note, outcome: 'granted', hash: 'nope' }, 1).hash,
    ).toBeNull();
  });
});

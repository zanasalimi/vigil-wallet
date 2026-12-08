import { noticeText } from './notice';

const context = { network: 'Base Sepolia', symbol: 'ETH', decimals: 18 };

describe('noticeText', () => {
  it('names the exact missing amount', () => {
    expect(noticeText({ kind: 'short-of-funds', shortfall: 1_500_000_000_000_000n }, context)).toBe(
      'You need 0.0015 ETH more on Base Sepolia to do this.',
    );
  });

  it('says what the network would refuse, when it said why', () => {
    expect(noticeText({ kind: 'would-fail', reason: 'Not ready' }, context)).toBe(
      'The network would refuse this: Not ready',
    );
    expect(noticeText({ kind: 'would-fail', reason: null }, context)).toBe(
      'The network would refuse this right now. Nothing was sent.',
    );
  });

  it('has a sentence for every kind of success', () => {
    const hash = '0x01';
    const kinds = ['setup', 'queue', 'execute', 'clear-expired', 'top-up'] as const;
    for (const what of kinds) {
      expect(noticeText({ kind: 'sent', what, hash }, context)).not.toBe('');
    }
  });
});

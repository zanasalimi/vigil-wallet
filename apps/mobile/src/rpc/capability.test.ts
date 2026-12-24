import { BaseError, HttpRequestError } from 'viem';

import { isCapabilityError, isRateLimitError } from './capability';

describe('isCapabilityError', () => {
  it.each([
    'Please specify an address in your request or, to remove restrictions, order a dedicated full node',
    'The method eth_getLogs does not exist/is not available',
    'Method "eth_getLogs" is not available for unregistered accounts',
    'ranges over 100 blocks are not supported on free plan',
    'Method not found',
  ])('recognises %s', (message) => {
    expect(isCapabilityError(new Error(message))).toBe(true);
  });

  it('recognises the JSON-RPC method-not-found code', () => {
    expect(isCapabilityError(Object.assign(new Error('x'), { code: -32601 }))).toBe(true);
  });

  it.each(['timeout', 'fetch failed', 'HTTP request failed', 'rate limited'])(
    'treats %s as a real failure',
    (message) => {
      expect(isCapabilityError(new Error(message))).toBe(false);
    },
  );

  it('treats non-errors as real failures', () => {
    expect(isCapabilityError('nope')).toBe(false);
  });
});

describe('isRateLimitError', () => {
  const refused = (status: number) =>
    new HttpRequestError({ url: 'https://node.example', status, details: '' });

  it('recognises an HTTP 429 with an empty body, also when viem wraps it', () => {
    expect(isRateLimitError(refused(429))).toBe(true);
    expect(isRateLimitError(new BaseError('Call failed.', { cause: refused(429) }))).toBe(true);
  });

  it('does not take another status for a limit', () => {
    expect(isRateLimitError(refused(500))).toBe(false);
  });
});

import { isCapabilityError } from './capability';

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

import { hostOf, validateRpcUrl } from './userEndpoint';

describe('validateRpcUrl', () => {
  it('accepts an https address and trims it', () => {
    expect(validateRpcUrl('  https://rpc.example.org/v1/key  ')).toEqual({
      ok: true,
      url: 'https://rpc.example.org/v1/key',
    });
  });

  it.each([
    ['', 'invalid'],
    ['not a url', 'invalid'],
    ['rpc.example.org', 'invalid'],
    ['http://rpc.example.org', 'insecure'],
    ['ws://rpc.example.org', 'insecure'],
    ['https://user:pass@rpc.example.org', 'credentials'],
    ['https://user@rpc.example.org', 'credentials'],
  ] as const)('refuses %p as %s', (text, reason) => {
    expect(validateRpcUrl(text)).toEqual({ ok: false, reason });
  });

  it('names the host and nothing of the path or key', () => {
    expect(hostOf('https://rpc.example.org/v2/secret-key?x=1')).toBe('rpc.example.org');
  });
});

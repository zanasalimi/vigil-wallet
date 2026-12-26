import { emptyPersona } from '../store/persona';
import { addWatchedToken, type WatchedToken } from './watch';

const token: WatchedToken = {
  chainId: 11155111,
  address: '0x1111111111111111111111111111111111111111',
  symbol: 'FOO',
  name: 'Foo',
  decimals: 18,
};

describe('addWatchedToken', () => {
  it('lists the token as hidden so it never shows on Home by itself', () => {
    const next = addWatchedToken(emptyPersona, token);
    expect(next.discovered).toEqual([token]);
    expect(next.tokenChoices[`11155111:${token.address}`]).toBe('hidden');
  });

  it('does not list the same token twice, whatever the address case', () => {
    const once = addWatchedToken(emptyPersona, token);
    const twice = addWatchedToken(once, {
      ...token,
      address: token.address.toUpperCase() as never,
    });
    expect(twice.discovered).toHaveLength(1);
  });

  it('leaves a token the user already chose to show as shown', () => {
    const shown = {
      ...emptyPersona,
      tokenChoices: { [`11155111:${token.address}`]: 'shown' as const },
    };
    expect(addWatchedToken(shown, token).tokenChoices[`11155111:${token.address}`]).toBe('shown');
  });
});

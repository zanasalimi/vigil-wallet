import { routeForTap } from './route';

describe('routeForTap', () => {
  it('opens the guardian home on a guardian phone', () => {
    expect(routeForTap('guardian')).toBe('/');
  });

  it('opens alerts on a wallet phone', () => {
    expect(routeForTap('wallet')).toBe('/alerts');
  });
});

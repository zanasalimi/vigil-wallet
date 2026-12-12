import { gasStatus } from './gas';

// The core prices three cancels; one stop is a third of that.
const floor = 3_000n;
const oneStop = floor / 3n;

describe('guardian gas', () => {
  it('has plenty at the floor and above', () => {
    expect(gasStatus(floor, floor)).toEqual({ kind: 'ok' });
    expect(gasStatus(floor * 10n, floor)).toEqual({ kind: 'ok' });
  });

  it('counts the stops left when below the floor, rounding down', () => {
    expect(gasStatus(floor - 1n, floor)).toEqual({ kind: 'low', stops: 2 });
    expect(gasStatus(oneStop, floor)).toEqual({ kind: 'low', stops: 1 });
  });

  it('has none when one stop is out of reach', () => {
    expect(gasStatus(oneStop - 1n, floor)).toEqual({ kind: 'none' });
    expect(gasStatus(0n, floor)).toEqual({ kind: 'none' });
  });

  it('claims nothing when the balance or the floor is unknown', () => {
    expect(gasStatus(null, floor)).toEqual({ kind: 'unknown' });
    expect(gasStatus(oneStop, null)).toEqual({ kind: 'unknown' });
    expect(gasStatus(oneStop, 0n)).toEqual({ kind: 'unknown' });
  });
});

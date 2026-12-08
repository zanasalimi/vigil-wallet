import { cancelGas, gasStatus } from './gas';

const fee = 1_000n;
const oneStop = cancelGas * fee;

describe('guardian gas', () => {
  it('has plenty for three or more stops', () => {
    expect(gasStatus(oneStop * 3n, fee)).toEqual({ kind: 'ok' });
  });

  it('counts the stops left when running low, rounding down', () => {
    expect(gasStatus(oneStop * 2n + oneStop - 1n, fee)).toEqual({ kind: 'low', stops: 2 });
    expect(gasStatus(oneStop, fee)).toEqual({ kind: 'low', stops: 1 });
  });

  it('has none when one stop is out of reach', () => {
    expect(gasStatus(oneStop - 1n, fee)).toEqual({ kind: 'none' });
    expect(gasStatus(0n, fee)).toEqual({ kind: 'none' });
  });

  it('claims nothing when the balance or the fee is unknown', () => {
    expect(gasStatus(null, fee)).toEqual({ kind: 'unknown' });
    expect(gasStatus(oneStop, null)).toEqual({ kind: 'unknown' });
    expect(gasStatus(oneStop, 0n)).toEqual({ kind: 'unknown' });
  });
});

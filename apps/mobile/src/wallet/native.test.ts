import { nativeCallsFrom, noPendingNative } from './native';

describe('nativeCallsFrom', () => {
  it('derives the decoy address through the signer and leaves verification to the review that has none yet', async () => {
    const decoyAddress = jest.fn(() =>
      Promise.resolve('0x52908400098527886E0F7030069857D2E4169EE7'),
    );
    const calls = nativeCallsFrom({ decoyAddress });
    await expect(calls.decoyAddress?.(0)).resolves.toBe(
      '0x52908400098527886E0F7030069857D2E4169EE7',
    );
    expect(decoyAddress).toHaveBeenCalledWith(0);
    expect(calls.verifyVault).toBeNull();
  });

  it('reports a signer that throws at once as a rejection the screen can retry', async () => {
    const calls = nativeCallsFrom({
      decoyAddress: () => {
        throw new Error('unavailable');
      },
    });
    await expect(calls.decoyAddress?.(0)).rejects.toThrow('unavailable');
  });

  it('keeps the build without a signer as it was', () => {
    expect(noPendingNative).toEqual({ decoyAddress: null, verifyVault: null });
  });
});

import { decodeFunctionData, encodeFunctionResult } from 'viem';

import { fakeReader, multicallAbi } from '../../test/fakes/reader';
import { readTogether } from './multicall';

const target = '0x2222222222222222222222222222222222222222' as const;
const reply = (results: { success: boolean; returnData: `0x${string}` }[]) =>
  encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result: results });

describe('readTogether', () => {
  it('returns every answer in the order asked', async () => {
    const reader = fakeReader('a', {
      call: () =>
        Promise.resolve(
          reply([
            { success: true, returnData: '0x01' },
            { success: true, returnData: '0x02' },
          ]),
        ),
    });
    const calls = [
      { to: target, data: '0xaa' as const },
      { to: target, data: '0xbb' as const },
    ];
    expect(await readTogether(reader, calls)).toEqual(['0x01', '0x02']);
  });

  it('fails the whole batch when one call reverted', async () => {
    const reader = fakeReader('a', {
      call: () => Promise.resolve(reply([{ success: false, returnData: '0x' }])),
    });
    await expect(readTogether(reader, [{ to: target, data: '0xaa' }])).rejects.toThrow();
  });

  it('fails when the answer holds a different number of results', async () => {
    const reader = fakeReader('a', { call: () => Promise.resolve(reply([])) });
    await expect(readTogether(reader, [{ to: target, data: '0xaa' }])).rejects.toThrow();
  });

  describe('with allowFailure', () => {
    it('returns each call result, including the ones that reverted', async () => {
      const reader = fakeReader('a', {
        call: () =>
          Promise.resolve(
            reply([
              { success: true, returnData: '0x01' },
              { success: false, returnData: '0x' },
            ]),
          ),
      });
      const calls = [
        { to: target, data: '0xaa' as const },
        { to: target, data: '0xbb' as const },
      ];
      expect(await readTogether(reader, calls, { allowFailure: true })).toEqual([
        { success: true, returnData: '0x01' },
        { success: false, returnData: '0x' },
      ]);
    });

    it('asks Multicall3 to let each call fail on its own', async () => {
      let sent = '';
      const reader = fakeReader('a', {
        call: (_to, data) => {
          sent = data;
          return Promise.resolve(reply([{ success: true, returnData: '0x01' }]));
        },
      });
      await readTogether(reader, [{ to: target, data: '0xaa' }], { allowFailure: true });
      const decoded = decodeFunctionData({ abi: multicallAbi, data: sent as `0x${string}` });
      expect(decoded.args[0]).toMatchObject([{ allowFailure: true }]);
    });

    it('still fails when the answer holds a different number of results', async () => {
      const reader = fakeReader('a', { call: () => Promise.resolve(reply([])) });
      await expect(
        readTogether(reader, [{ to: target, data: '0xaa' }], { allowFailure: true }),
      ).rejects.toThrow();
    });
  });
});

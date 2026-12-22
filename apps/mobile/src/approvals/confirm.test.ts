import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { multicall3 } from '../rpc/multicall';
import { confirmApprovals, permit2 } from './confirm';
import type { ApprovalRecord } from './types';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const other = '0x2222222222222222222222222222222222222222';
const now = 1_800_000_000;
const erc165Selector = '0x01ffc9a7';
const erc721Id = '80ac58cd';

const aggregate = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
]);

const base: ApprovalRecord = {
  token,
  spender,
  standard: 'erc20',
  amount: 5n,
  tokenId: null,
  blockNumber: 1n,
  approvedAtMs: null,
};

interface Answer {
  success: boolean;
  data: Hex;
}

/** A Multicall3 that answers each inner call by the function the test says it expects. */
function multicallReader(
  answers: Answer[],
  seen: { calls: { target: Address; data: Hex }[] } = { calls: [] },
  /** How the token answers the ERC-165 probe; a plain ERC-20 has no such function and reverts. */
  probe: Answer = { success: false, data: '0x' },
) {
  return fakeReader('a', {
    call: (to, data) => {
      expect(to).toBe(multicall3);
      const decoded = decodeFunctionData({ abi: aggregate, data });
      const [calls] = decoded.args;
      if (calls.every((entry) => entry.callData.startsWith(erc165Selector))) {
        return Promise.resolve(
          encodeFunctionResult({
            abi: aggregate,
            functionName: 'aggregate3',
            result: calls.map(() => ({ success: probe.success, returnData: probe.data })),
          }),
        );
      }
      seen.calls = calls.map((entry) => ({ target: entry.target, data: entry.callData }));
      return Promise.resolve(
        encodeFunctionResult({
          abi: aggregate,
          functionName: 'aggregate3',
          result: answers.map((answer) => ({ success: answer.success, returnData: answer.data })),
        }),
      );
    },
  });
}

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

describe('confirmApprovals', () => {
  it('reads the allowance from the chain, not the server', async () => {
    const seen = { calls: [] as { target: Address; data: Hex }[] };
    const reader = multicallReader([{ success: true, data: word(7n) }], seen);
    const [result] = await confirmApprovals([reader], owner, [base], now);
    expect(result).toEqual({ kind: 'active', amount: 7n });
    expect(seen.calls).toHaveLength(1);
    expect(seen.calls[0]?.target).toBe(token);
    expect(seen.calls[0]?.data).toBe(
      encodeFunctionData({
        abi: parseAbi(['function allowance(address,address) returns (uint256)']),
        functionName: 'allowance',
        args: [owner, spender],
      }),
    );
  });

  it('asks the token whether it is an ERC-721 before an allowance revoke is allowed', async () => {
    const probes: { target: Address; data: Hex }[] = [];
    const reader = fakeReader('a', {
      call: (_to, data) => {
        const [calls] = decodeFunctionData({ abi: aggregate, data }).args;
        const isProbe = calls.every((entry) => entry.callData.startsWith(erc165Selector));
        if (isProbe) {
          probes.push(...calls.map((entry) => ({ target: entry.target, data: entry.callData })));
        }
        return Promise.resolve(
          encodeFunctionResult({
            abi: aggregate,
            functionName: 'aggregate3',
            result: calls.map(() => ({
              success: !isProbe,
              returnData: isProbe ? ('0x' as const) : word(7n),
            })),
          }),
        );
      },
    });
    await confirmApprovals([reader], owner, [base], now);
    expect(probes).toHaveLength(1);
    expect(probes[0]?.target).toBe(token);
    expect(probes[0]?.data.startsWith(`${erc165Selector}${erc721Id}`)).toBe(true);
  });

  it('marks a token that answers yes to the ERC-721 interface as not revocable here', async () => {
    const reader = multicallReader([{ success: true, data: word(7n) }], undefined, {
      success: true,
      data: encodeAbiParameters([{ type: 'bool' }], [true]),
    });
    expect(await confirmApprovals([reader], owner, [base], now)).toEqual([
      { kind: 'nft-collection' },
    ]);
  });

  it('keeps an allowance revocable when the ERC-165 answer is no or garbage', async () => {
    for (const probe of [
      { success: true, data: encodeAbiParameters([{ type: 'bool' }], [false]) },
      { success: true, data: word(7n) },
    ]) {
      const reader = multicallReader([{ success: true, data: word(7n) }], undefined, probe);
      expect(await confirmApprovals([reader], owner, [base], now)).toEqual([
        { kind: 'active', amount: 7n },
      ]);
    }
  });

  it('leaves the row unconfirmed when the probe cannot be read at all', async () => {
    const reader = fakeReader('a', {
      call: (_to, data) => {
        const [calls] = decodeFunctionData({ abi: aggregate, data }).args;
        if (calls.every((entry) => entry.callData.startsWith(erc165Selector))) {
          return Promise.reject(new Error('down'));
        }
        return Promise.resolve(
          encodeFunctionResult({
            abi: aggregate,
            functionName: 'aggregate3',
            result: calls.map(() => ({ success: true, returnData: word(7n) })),
          }),
        );
      },
    });
    expect(await confirmApprovals([reader], owner, [base], now)).toEqual([{ kind: 'unconfirmed' }]);
  });

  it('drops an allowance that reads zero', async () => {
    const reader = multicallReader([{ success: true, data: word(0n) }]);
    expect(await confirmApprovals([reader], owner, [base], now)).toEqual([{ kind: 'gone' }]);
  });

  it('keeps a row whose read failed, marked unconfirmed', async () => {
    const reader = multicallReader([{ success: false, data: '0x' }]);
    expect(await confirmApprovals([reader], owner, [base], now)).toEqual([{ kind: 'unconfirmed' }]);
  });

  it('keeps every row unconfirmed when no endpoint answers', async () => {
    const reader = fakeReader('a', { call: () => Promise.reject(new Error('down')) });
    expect(await confirmApprovals([reader], owner, [base, base], now)).toEqual([
      { kind: 'unconfirmed' },
      { kind: 'unconfirmed' },
    ]);
  });

  it('falls back to the next endpoint', async () => {
    const down = fakeReader('a', { call: () => Promise.reject(new Error('down')) });
    const up = multicallReader([{ success: true, data: word(3n) }]);
    expect(await confirmApprovals([down, up], owner, [base], now)).toEqual([
      { kind: 'active', amount: 3n },
    ]);
  });

  it('checks an erc721 token against the address approved for it', async () => {
    const nft = { ...base, standard: 'erc721' as const, amount: null, tokenId: 9n };
    const approved = (who: Address): Answer => ({
      success: true,
      data: encodeAbiParameters([{ type: 'address' }], [who]),
    });
    const reader = multicallReader([approved(spender), approved(other)]);
    expect(await confirmApprovals([reader], owner, [nft, nft], now)).toEqual([
      { kind: 'active', amount: null },
      { kind: 'gone' },
    ]);
  });

  it('checks operator grants for erc721 and erc1155', async () => {
    const all = { ...base, standard: 'erc721_all' as const, amount: null };
    const flag = (value: boolean): Answer => ({
      success: true,
      data: encodeAbiParameters([{ type: 'bool' }], [value]),
    });
    const reader = multicallReader([flag(true), flag(false)]);
    expect(
      await confirmApprovals([reader], owner, [all, { ...all, standard: 'erc1155_all' }], now),
    ).toEqual([{ kind: 'active', amount: null }, { kind: 'gone' }]);
  });

  it('reads a Permit2 allowance and drops an expired one', async () => {
    const entry = { ...base, standard: 'permit2' as const };
    const packed = (amount: bigint, expiration: number): Answer => ({
      success: true,
      data: encodeAbiParameters(
        [{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }],
        [amount, expiration, 0],
      ),
    });
    const seen = { calls: [] as { target: Address; data: Hex }[] };
    const reader = multicallReader(
      [packed(10n, now + 100), packed(10n, now - 1), packed(0n, now + 100)],
      seen,
    );
    expect(await confirmApprovals([reader], owner, [entry, entry, entry], now)).toEqual([
      { kind: 'active', amount: 10n },
      { kind: 'gone' },
      { kind: 'gone' },
    ]);
    expect(seen.calls[0]?.target).toBe(permit2);
  });

  it('splits a long list into several calls', async () => {
    let calls = 0;
    const reader = fakeReader('a', {
      call: (_to, data) => {
        const [list] = decodeFunctionData({ abi: aggregate, data }).args;
        const isProbe = list.every((entry) => entry.callData.startsWith(erc165Selector));
        if (!isProbe) calls += 1;
        return Promise.resolve(
          encodeFunctionResult({
            abi: aggregate,
            functionName: 'aggregate3',
            result: list.map(() => ({ success: !isProbe, returnData: isProbe ? '0x' : word(1n) })),
          }),
        );
      },
    });
    const rows = Array.from({ length: 250 }, () => base);
    const result = await confirmApprovals([reader], owner, rows, now);
    expect(result).toHaveLength(250);
    expect(calls).toBe(3);
  });

  it('answers nothing for no rows without a call', async () => {
    expect(await confirmApprovals([], owner, [], now)).toEqual([]);
  });
});

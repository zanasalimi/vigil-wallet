import * as core from '@vigil/core-ffi';

import { coreRiskSubjects, subjectsOfSummary, type SummaryParts } from './riskSubjects';

jest.mock('@vigil/core-ffi', () => ({
  summarize: jest.fn(),
  maxRiskSubjects: jest.fn(() => 12),
  Signer: { Derived: { new: (inner: unknown) => ({ tag: 'Derived', inner }) } },
  Requester: { Wallet: { new: () => ({ tag: 'Wallet' }) } },
  SignRequest: {
    Transaction: { new: (inner: unknown) => ({ tag: 'Transaction', inner }) },
    TypedData: { new: (inner: unknown) => ({ tag: 'TypedData', inner }) },
  },
}));

const summarize = jest.mocked(core.summarize);
const maxRiskSubjects = jest.mocked(core.maxRiskSubjects);
const drainer = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';
const token = '0xFE08e0fDedfA79975cccf8632c61579c6De280E8';
const friend = '0x1111111111111111111111111111111111111111';

const empty: SummaryParts = { calls: [] };

describe('subjectsOfSummary', () => {
  it('asks about the contract a transaction is sent to as a target', () => {
    expect(subjectsOfSummary({ ...empty, transaction: { to: token } })).toEqual([
      { address: token, role: 'target' },
    ]);
  });

  it('asks about the spender of an approval and the operator of a collection grant', () => {
    const parts: SummaryParts = {
      transaction: { to: token },
      calls: [
        {
          name: 'approve',
          args: [
            { path: 'spender', value: drainer },
            { path: 'value', value: '1' },
          ],
        },
        { name: 'setApprovalForAll', args: [{ path: 'operator', value: friend }] },
      ],
    };
    expect(subjectsOfSummary(parts)).toEqual([
      { address: token, role: 'target' },
      { address: drainer, role: 'spender' },
      { address: friend, role: 'spender' },
    ]);
  });

  it('asks about the recipient of a token transfer', () => {
    const parts: SummaryParts = {
      transaction: { to: token },
      calls: [{ name: 'transfer', args: [{ path: 'to', value: friend }] }],
    };
    expect(subjectsOfSummary(parts)).toContainEqual({ address: friend, role: 'recipient' });
  });

  it.each([['safeTransferFrom'], ['transferFrom'], ['multiSend'], ['whatever']])(
    'asks about every recipient the core lists, whatever the call is named (%s)',
    (name) => {
      const parts: SummaryParts = {
        calls: [{ name, args: [{ path: 'to', value: friend }] }],
      };
      expect(subjectsOfSummary(parts)).toContainEqual({ address: friend, role: 'recipient' });
    },
  );

  it('asks about the recipient of a swap and of collected fees', () => {
    const parts: SummaryParts = {
      calls: [
        { name: 'exactInputSingle', args: [{ path: 'recipient', value: friend }] },
        { name: 'collect', args: [{ path: 'recipient', value: drainer }] },
      ],
    };
    expect(subjectsOfSummary(parts)).toEqual([
      { address: friend, role: 'recipient' },
      { address: drainer, role: 'recipient' },
    ]);
  });

  it('reads the spenders and the verifying contract of typed data', () => {
    const parts: SummaryParts = {
      calls: [],
      typedData: {
        grants: [{ spender: drainer }],
        domain: { verifyingContract: token },
      },
    };
    expect(subjectsOfSummary(parts)).toEqual([
      { address: drainer, role: 'spender' },
      { address: token, role: 'target' },
    ]);
  });

  it('asks about the collection a bid pays for, and not about one a listing gives away', () => {
    const collection = {
      asset: { tag: 'Erc721', inner: { token: friend, tokenId: '7' } },
    };
    const money = { asset: { tag: 'Native' } };
    const typedData = (gives: unknown[], gets: unknown[]): NonNullable<SummaryParts['typedData']> =>
      ({
        grants: [],
        domain: { verifyingContract: token },
        order: { gives, gets },
      }) as NonNullable<SummaryParts['typedData']>;
    expect(
      subjectsOfSummary({ calls: [], typedData: typedData([money], [collection]) }),
    ).toContainEqual({
      address: friend,
      role: 'target',
    });
    expect(
      subjectsOfSummary({ calls: [], typedData: typedData([collection], [money]) }),
    ).not.toContainEqual({ address: friend, role: 'target' });
  });

  it('takes how many addresses to ask about from the core', () => {
    maxRiskSubjects.mockReturnValueOnce(2);
    const many = Array.from({ length: 5 }, (_v, index) => ({
      name: 'approve',
      args: [{ path: 'spender', value: `0x${(index + 1).toString(16).padStart(40, '0')}` }],
    }));
    expect(subjectsOfSummary({ calls: many })).toHaveLength(2);
  });

  it('lists an address once per role and at most twelve addresses', () => {
    const many = Array.from({ length: 20 }, (_v, index) => ({
      name: 'approve',
      args: [{ path: 'spender', value: `0x${(index + 1).toString(16).padStart(40, '0')}` }],
    }));
    const subjects = subjectsOfSummary({
      calls: [...many, ...many],
    });
    expect(subjects).toHaveLength(12);
    expect(new Set(subjects.map((s) => s.address)).size).toBe(12);
  });

  it('ignores values that are not addresses', () => {
    expect(
      subjectsOfSummary({
        calls: [{ name: 'approve', args: [{ path: 'spender', value: 'nope' }] }],
      }),
    ).toEqual([]);
  });
});

describe('coreRiskSubjects', () => {
  it('summarises the exact bytes without any verdict and reads the subjects from the result', () => {
    summarize.mockReturnValue({
      summary: { transaction: { to: token }, calls: [] },
    } as never);
    const subjects = coreRiskSubjects({
      kind: 'transaction',
      chainId: 11155111,
      from: friend,
      unsignedTransaction: '0x02ab',
    });
    expect(subjects).toEqual([{ address: token, role: 'target' }]);
    const [request, verdicts, , from] = summarize.mock.calls[0] ?? [];
    expect(verdicts).toEqual([]);
    expect(from).toBe(friend);
    expect(request).toMatchObject({ tag: 'Transaction' });
  });

  it('is null when the core cannot read the request', () => {
    summarize.mockImplementation(() => {
      throw new Error('refused');
    });
    expect(
      coreRiskSubjects({ kind: 'typed_data', chainId: 1, from: friend, json: '{}' }),
    ).toBeNull();
  });
});

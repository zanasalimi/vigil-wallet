import { subjectsOfSummary, type SummaryParts } from './riskSubjects';

jest.mock('@vigil/core-ffi', () => ({ maxRiskSubjects: () => 12 }));

const owner = '0x00000000000000000000000000000000000A11cE';
const collection = '0xFE08e0fDedfA79975cccf8632c61579c6De280E8';
const drainer = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';

// An NFT leaves the wallet through safeTransferFrom far more often than through
// transferFrom. The server can only warn about a recipient the app asks it about.
describe('recipients of NFT transfers', () => {
  it.each(['safeTransferFrom', 'safeBatchTransferFrom'])(
    'asks about the recipient of %s',
    (name) => {
      const parts: SummaryParts = {
        transaction: { to: collection },
        calls: [
          {
            name,
            args: [
              { path: 'from', value: owner },
              { path: 'to', value: drainer },
              { path: 'id', value: '1' },
            ],
          },
        ],
      };
      expect(subjectsOfSummary(parts)).toContainEqual({ address: drainer, role: 'recipient' });
    },
  );
});

// A batch can forward coin as well as tokens. The core lists such an entry as `sendCoin` with
// the address it pays, and that address needs a verdict like any other recipient.
describe('recipients of coin a batch forwards', () => {
  it('asks about the address a batch entry pays', () => {
    const parts: SummaryParts = {
      transaction: { to: collection },
      calls: [
        {
          name: 'sendCoin',
          args: [
            { path: 'to', value: drainer },
            { path: 'value', value: '1' },
          ],
        },
      ],
    };
    expect(subjectsOfSummary(parts)).toContainEqual({ address: drainer, role: 'recipient' });
  });
});

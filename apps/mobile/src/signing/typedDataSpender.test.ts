import { fakeReader } from '../../test/fakes/reader';

import { signerAccount } from '../../test/fakes/wallets';
import type { ChainAccess } from '../rpc/access';
import type { NativeSigning, TypedDataRequest } from './native';
import { createSigningService } from './service';

// A permit or Permit2 signature hands a spender the right to move tokens later. The red for a
// spender with no code must not depend on the server alone: the app reads the code itself
// through both signing sources, as it already does for an on-chain approve.

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const spender = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';
const requester = { kind: 'dapp', domain: 'app.example.org', verified: true } as const;
const permit = JSON.stringify({
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  primaryType: 'Permit',
  domain: {
    name: 'USD Coin',
    version: '2',
    chainId: 11155111,
    verifyingContract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  },
  message: {
    owner: account,
    spender,
    value: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
    nonce: 0,
    deadline: 4102444800,
  },
});

function noCodeAnywhere(): ChainAccess {
  const empty = () => Promise.resolve('0x' as const);
  return {
    signingPair: () => [
      fakeReader('https://a.example', {
        code: empty,
        head: () => Promise.reject(new Error('n/a')),
      }),
      fakeReader('https://b.example', { code: empty }),
    ],
    display: () => [],
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

function nativeRecording() {
  const requests: TypedDataRequest[] = [];
  const native: NativeSigning = {
    accounts: () => Promise.resolve([signerAccount(0, account)]),
    signers: () => Promise.resolve([signerAccount(0, account)]),
    requestSignature: () => Promise.resolve({ kind: 'cancelled' }),
    signMessage: () => Promise.resolve({ kind: 'cancelled' }),
    signSafeTx: () => Promise.resolve({ kind: 'cancelled' }),
    signReplaceGuardian: () => Promise.resolve({ kind: 'cancelled' }),
    createVault: () => Promise.resolve({ kind: 'cancelled' }),
    signTypedData: (request) => {
      requests.push(request);
      return Promise.resolve({ kind: 'cancelled' });
    },
  };
  return { native, requests };
}

describe('typed data whose spender has no contract code', () => {
  it('raises spender_is_eoa for a permit when both readers see no code', async () => {
    const { native, requests } = nativeRecording();
    await createSigningService({
      signing: native,
      access: noCodeAnywhere(),
      riskSubjects: () => [{ address: spender, role: 'spender' }],
    }).signTypedData({ requester, account, chainId: 11155111, json: permit });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.cautions).toContain('spender_is_eoa');
  });

  it('raises it even when the server answered with no reasons about the spender', async () => {
    const { native, requests } = nativeRecording();
    const clean = { envelope: 'AA==', requestHash: '00'.repeat(32), minBlock: '1' };
    await createSigningService({
      signing: native,
      access: noCodeAnywhere(),
      riskSubjects: () => [{ address: spender, role: 'spender' }],
      risk: () => Promise.resolve({ ok: true, verdict: clean }),
    }).signTypedData({ requester, account, chainId: 11155111, json: permit });

    expect(requests[0]?.cautions).toContain('spender_is_eoa');
  });
});

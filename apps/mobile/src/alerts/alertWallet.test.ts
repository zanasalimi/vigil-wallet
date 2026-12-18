import type { Address } from 'viem';

import { walletIdOf } from '../../test/fakes/wallets';
import { emptyPersona, type PersonaData } from '../store/persona';
import type { WalletAccount } from '../wallet/services';
import { walletOfAlert } from './alertWallet';
import type { Alert } from './types';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const a: WalletAccount = {
  walletId: walletIdOf(1),
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  name: 'Main',
};
const b: WalletAccount = {
  walletId: walletIdOf(2),
  address: '0x00000000000000000000000000000000000000a2',
  name: 'Savings',
};

const alert = (overrides: Partial<Alert> = {}): Alert => ({
  key: 'k',
  kind: 'contract_hacked',
  level: 'red',
  chainId: 1,
  address: spender,
  role: 'spender',
  nonce: '',
  flagId: '1',
  blockNumber: 1n,
  facts: {},
  state: 'open',
  count: 1,
  firstSeenMs: 0,
  lastSeenMs: 0,
  handledAtMs: null,
  expectedUntilMs: null,
  ...overrides,
});

const held = (account: Address) => ({
  chainId: 1,
  account,
  records: [
    {
      token: spender,
      spender,
      standard: 'erc20' as const,
      amount: 1n,
      tokenId: null,
      blockNumber: 1n,
      approvedAtMs: null,
    },
  ],
  risk: [],
  toBlock: 1n,
  headBlock: 1n,
  atMs: 1,
});
const persona = (accounts: Address[]): PersonaData => ({
  ...emptyPersona,
  approvals: Object.fromEntries(accounts.map((account, at) => [String(at), held(account)])),
});

describe('walletOfAlert', () => {
  it('is the wallet named on the alert, never the one on Home', () => {
    expect(walletOfAlert(alert({ walletId: b.walletId }), [a, b], persona([a.address]))).toBe(b);
  });

  it('is nobody when that wallet is gone', () => {
    expect(walletOfAlert(alert({ walletId: walletIdOf(9) }), [a, b], persona([]))).toBeNull();
  });

  it('finds the single wallet that holds the approval for an older alert', () => {
    expect(walletOfAlert(alert(), [a, b], persona([b.address]))).toBe(b);
  });

  it('refuses to guess when an older alert fits two wallets or none', () => {
    expect(walletOfAlert(alert(), [a, b], persona([a.address, b.address]))).toBeNull();
    expect(walletOfAlert(alert(), [a, b], persona([]))).toBeNull();
  });

  it('is nobody for a vault alert', () => {
    expect(walletOfAlert(alert({ role: 'vault' }), [a, b], persona([a.address]))).toBeNull();
  });
});

import { getAddress, type Address } from 'viem';

import { walletIdOf } from '../../test/fakes/wallets';
import { scanWallets, type ScanTarget } from './scanAll';

const addressOf = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
const POSITIONS = 8;

function positions(listed: number, pads: number): string[] {
  return [
    ...Array.from({ length: listed }, (_, n) => addressOf(n + 1)),
    ...Array.from({ length: pads }, (_, n) => addressOf(0xa0 + n)),
  ];
}

function run(signing: number, addresses: string[], failing?: number) {
  const accounts = Array.from({ length: signing }, (_, n) => ({
    walletId: walletIdOf(n),
    address: addressOf(n + 1),
  }));
  const scanned: string[] = [];
  const target = (label: string, address: string): ScanTarget => ({
    load: () => {
      scanned.push(`${label}:${address}`);
      return label === 'wallet' && failing === Number(BigInt(address)) - 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve();
    },
  });
  return {
    scanned,
    done: scanWallets({
      accounts,
      addresses,
      forWallet: (account) => target('wallet', account.address),
      forOther: (address) => target('other', address),
    }),
  };
}

describe('scanWallets', () => {
  it('makes the same number of scans for one wallet as for three', async () => {
    const one = run(1, positions(1, POSITIONS - 1));
    await one.done;
    const three = run(3, positions(3, POSITIONS - 3));
    await three.done;
    expect(one.scanned).toHaveLength(POSITIONS);
    expect(three.scanned).toHaveLength(POSITIONS);
  });

  it('scans a signing wallet for real and every other position as a throwaway', async () => {
    const result = run(2, positions(2, POSITIONS - 2));
    await result.done;
    expect(result.scanned.filter((entry) => entry.startsWith('wallet:'))).toHaveLength(2);
    expect(result.scanned.filter((entry) => entry.startsWith('other:'))).toHaveLength(
      POSITIONS - 2,
    );
  });

  it('keeps scanning the other positions when one scan fails', async () => {
    const result = run(3, positions(3, POSITIONS - 3), 0);
    await result.done;
    expect(result.scanned).toHaveLength(POSITIONS);
  });
});

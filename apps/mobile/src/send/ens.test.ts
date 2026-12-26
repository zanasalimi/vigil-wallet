import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { resolveName } from './ens';

const a = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const b = '0x1111111111111111111111111111111111111111';

function accessOf(first: ChainReader, second: ChainReader): ChainAccess {
  return {
    signingPair: () => null,
    display: () => [],
    ensPair: () => [first, second],
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

const answering = (url: string, byCoin: (coinType: bigint | null) => string | null) =>
  fakeReader(url, {
    ensAddress: (_name, coinType) => Promise.resolve(byCoin(coinType) as typeof a | null),
  });

describe('resolveName', () => {
  const sepolia = chainById(11155111);
  const base = chainById(84532);

  it('returns the address both sources agree on', async () => {
    const reader = (url: string) => answering(url, () => a);
    expect(
      await resolveName(accessOf(reader('x'), reader('y')), 'testnet', sepolia, 'ali.eth'),
    ).toEqual({
      kind: 'resolved',
      name: 'ali.eth',
      address: a,
      chainRecordMissing: false,
    });
  });

  it('normalises the name before asking', async () => {
    const asked: string[] = [];
    const reader = (url: string) =>
      fakeReader(url, {
        ensAddress: (name) => {
          asked.push(name);
          return Promise.resolve(a);
        },
      });
    await resolveName(accessOf(reader('x'), reader('y')), 'testnet', sepolia, 'ALI.eth');
    expect(new Set(asked)).toEqual(new Set(['ali.eth']));
  });

  it('refuses names that fail normalisation or mix scripts', async () => {
    const reader = (url: string) => answering(url, () => a);
    const access = accessOf(reader('x'), reader('y'));
    expect((await resolveName(access, 'testnet', sepolia, 'al\u200Bi.eth')).kind).toBe('unusual');
    expect((await resolveName(access, 'testnet', sepolia, 'pаypal.eth')).kind).toBe('unusual');
    expect((await resolveName(access, 'testnet', sepolia, 'a..eth')).kind).toBe('unusual');
  });

  it('reports no address when both sources have none', async () => {
    const reader = (url: string) => answering(url, () => null);
    expect(
      await resolveName(accessOf(reader('x'), reader('y')), 'testnet', sepolia, 'ali.eth'),
    ).toEqual({
      kind: 'no-address',
      name: 'ali.eth',
    });
  });

  it('does not trust sources that disagree', async () => {
    expect(
      (
        await resolveName(
          accessOf(
            answering('x', () => a),
            answering('y', () => b),
          ),
          'testnet',
          sepolia,
          'ali.eth',
        )
      ).kind,
    ).toBe('unconfirmed');
  });

  it('does not trust a single source', async () => {
    expect(
      (
        await resolveName(
          accessOf(
            answering('x', () => a),
            fakeReader('y'),
          ),
          'testnet',
          sepolia,
          'ali.eth',
        )
      ).kind,
    ).toBe('unconfirmed');
  });

  it('is unconfirmed when no two sources are live', async () => {
    const none: ChainAccess = {
      signingPair: () => null,
      display: () => [],
      ensPair: () => null,
      allDown: () => true,
      setUserUrls: () => undefined,
      probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
    };
    expect((await resolveName(none, 'testnet', sepolia, 'ali.eth')).kind).toBe('unconfirmed');
  });

  it('prefers the chain-specific record on a layer two and falls back to the main address', async () => {
    const withRecord = (url: string) =>
      answering(url, (coin) => (coin === 0x80000000n + 84532n ? b : a));
    const specific = await resolveName(
      accessOf(withRecord('x'), withRecord('y')),
      'testnet',
      base,
      'ali.eth',
    );
    expect(specific).toMatchObject({ kind: 'resolved', address: b, chainRecordMissing: false });
    const withoutRecord = (url: string) => answering(url, (coin) => (coin === null ? a : null));
    const fallback = await resolveName(
      accessOf(withoutRecord('x'), withoutRecord('y')),
      'testnet',
      base,
      'ali.eth',
    );
    expect(fallback).toMatchObject({ kind: 'resolved', address: a, chainRecordMissing: true });
  });
});

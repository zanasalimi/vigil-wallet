import type { BookPairing, BookVault, PairingBook } from '../../modules/signer';
import { walletIdOf } from './wallets';
import type { AdapterDeps } from '../../src/vaultbook/deps';
import { createBookHandle } from '../../src/vaultbook/bookStore';
import { emptyPersona } from '../../src/store/persona';
import { createStore } from '../../src/store/store';
import type { ChainReader } from '../../src/rpc/reader';
import {
  accessWith,
  absentBackend,
  testAccount,
  unavailableVaultCore,
  unavailableVaultSigner,
} from './services';
import { fakeReader } from './reader';
import { fakeSigner } from './signer';
import { fakeVault, type FakeVault } from './vault';
import type { Vault } from '../../src/vault/vault';

export const safeA = '0x00000000000000000000000000000000000000a1';
export const delayA = '0x00000000000000000000000000000000000000d1';
export const ownerKey = '0x00000000000000000000000000000000000000b1';
export const guardianKey = '0x00000000000000000000000000000000000000c1';
export const pairingA = 'aa'.repeat(32);

export function pairingOf(overrides: Partial<BookPairing> = {}): BookPairing {
  return {
    id: pairingA,
    role: 'owner',
    key: { kind: 'account', index: 1, walletId: walletIdOf(1) },
    own: ownerKey,
    peer: guardianKey,
    peerLabel: 'Sam phone',
    ownerName: 'Savings',
    chainId: '84532',
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
    createdAt: '1700000000',
    restored: false,
    ...overrides,
  };
}

export function vaultOf(overrides: Partial<BookVault> = {}): BookVault {
  return {
    pairingId: pairingA,
    role: 'owner',
    state: { kind: 'checked' },
    vault: {
      chainId: '84532',
      safe: safeA,
      delay: delayA,
      canceller: '0x00000000000000000000000000000000000000e1',
      guardian: guardianKey,
      owner: ownerKey,
    },
    legacyKey: false,
    ...overrides,
  };
}

export function bookOf(pairings: BookPairing[] = [], vaults: BookVault[] = []): PairingBook {
  return { pairings, vaults, successors: [] };
}

export const ownerBook = bookOf([pairingOf()], [vaultOf()]);
export const guardianBook = bookOf(
  [
    pairingOf({
      role: 'guardian',
      key: { kind: 'guardian', address: guardianKey, index: 0 },
      own: guardianKey,
      peer: ownerKey,
    }),
  ],
  [vaultOf({ role: 'guardian' })],
);

const head = { number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n };

/** A reader that answers the chain questions the vault flows ask and fails the rest. */
export function adapterReader(url: string, extra: Partial<ChainReader> = {}): ChainReader {
  return fakeReader(url, {
    head: () => Promise.resolve(head),
    priorityFee: () => Promise.resolve(100n),
    balance: () => Promise.resolve(10n ** 18n),
    transactionCount: () => Promise.resolve(0),
    code: () => Promise.resolve('0x'),
    l1Fee: () => Promise.resolve(0n),
    ...extra,
  });
}

export interface AdapterOptions {
  book?: PairingBook;
  vault?: Partial<Vault>;
  readers?: readonly ChainReader[];
  deps?: Partial<AdapterDeps>;
}

export function adapterDeps(options: AdapterOptions = {}): AdapterDeps & { fake: FakeVault } {
  const fake = fakeVault({ book: options.book ?? bookOf() });
  const vault: Vault = { ...fake, ...options.vault };
  return {
    fake,
    vault,
    book: createBookHandle(vault),
    persona: createStore(emptyPersona),
    access: accessWith(options.readers ?? [adapterReader('a'), adapterReader('b')]),
    vaultCore: { ...unavailableVaultCore, verify: () => ({ kind: 'protected' }) },
    vaultSigner: unavailableVaultSigner,
    signer: fakeSigner({ kind: 'unavailable' }, [testAccount]),
    backend: absentBackend(),
    randomSalt: () => `0x${'09'.repeat(32)}`,
    nowMs: () => 1_800_000_000_000,
    sleep: () => Promise.resolve(),
    random: () => 0,
    every: () => () => undefined,
    label: () => 'Test phone',
    ...options.deps,
  };
}

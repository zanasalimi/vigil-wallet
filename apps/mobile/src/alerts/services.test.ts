import { emptyPersona, type PersonaData } from '../store/persona';
import type { VaultRecord } from '../vaults/types';
import { fakeMatcher } from '../../test/fakes/matcher';
import type { PairingBook } from '../../modules/signer';
import { emptyBook } from '../vaultbook/bookStore';
import { emptyInstallFlags, mergeFlags } from './cache';
import { matchPersona } from './persona';
import { createAlertServices } from './services';
import { emptyAlerts } from './types';

const make = (options: Parameters<typeof createAlertServices>[0] = { matcher: fakeMatcher }) =>
  createAlertServices(options);

const pinned = {
  chainId: '84532',
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  guardian: '0x27b1fdb04752bbc536007a920d24acb045561c26',
  owner: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
};

function bookOf(...vaults: PairingBook['vaults']): PairingBook {
  return { pairings: [], vaults, successors: [] };
}

const guardianBook = bookOf({
  pairingId: 'aa',
  role: 'guardian',
  state: { kind: 'checked' },
  vault: pinned,
  legacyKey: false,
});

const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe: '0x52908400098527886E0F7030069857D2E4169EE7',
    delay: '0x8617E340B3D01FA5F11F306F4090FD50E238070D',
    canceller: '0xde709f2102306220921060314715629080e2fb77',
    owner: '0x27b1fdb04752bbc536007a920d24acb045561c26',
    guardian: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Pixel',
  createdBlock: 1n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

describe('createAlertServices', () => {
  it('has no vaults to watch for a persona that made none', () => {
    expect(make().vaultsOf(emptyPersona, emptyBook)).toEqual([]);
  });

  it('watches the vaults the persona owns, by Safe and Delay', () => {
    const persona: PersonaData = { ...emptyPersona, vaults: [record] };
    expect(make().vaultsOf(persona, emptyBook)).toEqual([
      { chainId: 84532, safe: record.config.safe, delay: record.config.delay },
    ]);
  });

  it('keeps no vault for a creation that is not yet verified', () => {
    const persona: PersonaData = {
      ...emptyPersona,
      pendingVaults: [{ config: record.config, guardianLabel: 'Pixel', txHash: null } as never],
    };
    expect(make().vaultsOf(persona, emptyBook)).toEqual([]);
  });

  it('takes the native storage and filter it is given and has none otherwise', () => {
    expect(make().storage).toBeNull();
    expect(make().filter).toBeNull();
    const storage = { load: () => Promise.resolve(null), save: () => Promise.resolve() };
    const filter = { update: () => Promise.resolve() };
    const services = make({ matcher: fakeMatcher, storage, filter });
    expect(services.storage).toBe(storage);
    expect(services.filter).toBe(filter);
  });

  it('hands out the matcher it was given, so the core decides in the app', () => {
    expect(make({ matcher: fakeMatcher }).matcher).toBe(fakeMatcher);
  });

  it('watches the vault a guardian install is paired to, though the persona stored none', () => {
    const services = make({ matcher: fakeMatcher });
    expect(services.vaultsOf(emptyPersona, guardianBook)).toEqual([
      {
        chainId: 84532,
        safe: '0x1111111111111111111111111111111111111111',
        delay: '0x2222222222222222222222222222222222222222',
      },
    ]);
  });

  it('lists a vault once when the persona and the book both know it', () => {
    const stored: VaultRecord = {
      ...record,
      config: { ...record.config, safe: '0x1111111111111111111111111111111111111111' },
    };
    const persona: PersonaData = { ...emptyPersona, vaults: [stored] };
    expect(make().vaultsOf(persona, guardianBook)).toEqual([
      { chainId: 84532, safe: stored.config.safe, delay: stored.config.delay },
    ]);
  });

  it('adds nothing for a vault that was forgotten or handed to a new guardian', () => {
    const handedOver = bookOf({
      pairingId: 'aa',
      role: 'guardian',
      state: { kind: 'inactive', successor: '0x4444444444444444444444444444444444444444' },
      vault: pinned,
      legacyKey: false,
    });
    expect(make().vaultsOf(emptyPersona, handedOver)).toEqual([]);
  });

  it('watches a vault the owner is still waiting to see created', () => {
    const waiting = bookOf({
      pairingId: 'aa',
      role: 'owner',
      state: { kind: 'provisional' },
      vault: pinned,
      legacyKey: false,
    });
    expect(make().vaultsOf(emptyPersona, waiting)).toHaveLength(1);
  });

  it('skips a pinned vault whose record it cannot read rather than failing the others', () => {
    const unreadable = {
      chainId: 'x',
      safe: 'nope',
      delay: 'nope',
      canceller: 'nope',
      guardian: 'nope',
      owner: 'nope',
    };
    const book = bookOf(
      {
        pairingId: 'bb',
        role: 'guardian',
        state: { kind: 'checked' },
        vault: unreadable,
        legacyKey: false,
      },
      ...guardianBook.vaults,
    );
    expect(make().vaultsOf(emptyPersona, book)).toHaveLength(1);
  });

  it('gives the guardian an alert for a queued withdrawal of its paired vault', () => {
    const services = make({ matcher: fakeMatcher });
    const cache = mergeFlags(
      emptyInstallFlags,
      [
        {
          id: '5',
          chainId: 84532,
          address: '0x1111111111111111111111111111111111111111',
          kind: 'vault_tx_queued',
          severity: 'red',
          blockNumber: 9n,
          publishedAtMs: 1,
          facts: { queue_nonce: '3' },
        },
      ],
      '5',
    );
    const result = matchPersona({
      cache,
      alerts: emptyAlerts,
      persona: emptyPersona,
      vaults: services.vaultsOf(emptyPersona, guardianBook),
      match: services.matcher,
      nowMs: 10,
    });
    expect(result.notify.map((alert) => alert.kind)).toEqual(['vault_withdrawal_queued']);
  });
});

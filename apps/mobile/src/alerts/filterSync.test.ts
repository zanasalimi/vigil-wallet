import type { Address } from 'viem';

import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { filterEntriesOf, syncFilter } from './filterSync';
import type { FilterPort } from './installNative';
import type { WatchedVault } from './types';

const spender: Address = '0x52908400098527886E0F7030069857D2E4169EE7';
const token: Address = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';
const account: Address = '0x27b1fdb04752bbc536007a920d24acb045561c26';

function withWatch(): PersonaData {
  return {
    ...emptyPersona,
    approvals: {
      a: {
        chainId: 84532,
        account,
        records: [{ spender }],
      } as unknown as PersonaData['approvals'][string],
    },
    balances: {
      b: { chainId: 84532, tokens: [{ token }] } as unknown as PersonaData['balances'][string],
    },
  };
}

function port(result: Promise<void> = Promise.resolve()) {
  const calls: { entries: readonly { chainId: number; address: string }[] }[] = [];
  const value: FilterPort = {
    update: (entries) => {
      calls.push({ entries });
      return result;
    },
  };
  return { value, calls };
}

const noVaults = (): readonly WatchedVault[] => [];
const safe: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const ownVault: WatchedVault = { chainId: 84532, safe, delay: token };

describe('filterEntriesOf', () => {
  it('lists the spenders and tokens this persona watches', () => {
    expect(filterEntriesOf(withWatch(), [])).toEqual([
      { chainId: 84532, address: spender },
      { chainId: 84532, address: token },
    ]);
  });

  it('adds the Safes of its vaults last, so they are the last to be dropped', () => {
    expect(filterEntriesOf(withWatch(), [ownVault]).at(-1)).toEqual({
      chainId: 84532,
      address: safe,
    });
  });

  it('never lists a Delay, which no flag is published on', () => {
    const ones = filterEntriesOf(emptyPersona, [{ ...ownVault, delay: spender }]);
    expect(ones).toEqual([{ chainId: 84532, address: safe }]);
  });

  it('lists an address once when it is also a spender', () => {
    const entries = filterEntriesOf(withWatch(), [{ ...ownVault, safe: spender }]);
    expect(entries.filter((entry) => entry.address === spender)).toHaveLength(1);
  });
});

describe('syncFilter', () => {
  it('moves the filter when the persona opens a vault', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    await syncFilter({ persona, vaults: () => [ownVault], port: value });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.entries.at(-1)).toEqual({ chainId: 84532, address: safe });
  });

  it('updates the filter once for a new watch set and remembers the set, not the inserts', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    expect(calls).toHaveLength(1);
    expect(persona.get().filterKey).not.toBe('');
    // The inserts to remove live in the signer's sealed store; the app has no field for them.
    expect(Object.keys(persona.get())).not.toContain('filterInserts');
  });

  it('moves the filter again when the watched set changes', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    persona.set((data) => ({ ...data, balances: {} }));
    await syncFilter({ persona, vaults: noVaults, port: value });
    expect(calls).toHaveLength(2);
  });

  it('does nothing while the watched set is the same', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    await syncFilter({ persona, vaults: noVaults, port: value });
    expect(calls).toHaveLength(1);
  });

  it('treats the same addresses in another case or order as the same set', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    persona.set((data) => ({
      ...data,
      balances: {
        b: {
          chainId: 84532,
          tokens: [{ token: token.toLowerCase() as Address }],
        } as unknown as PersonaData['balances'][string],
      },
    }));
    await syncFilter({ persona, vaults: noVaults, port: value });
    expect(calls).toHaveLength(1);
  });

  it('runs the same way for a persona that watches nothing', async () => {
    const persona = createStore(emptyPersona);
    const { value, calls } = port();
    await syncFilter({ persona, vaults: noVaults, port: value });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.entries).toEqual([]);
  });

  it('keeps the old state and tries again next time when the update fails', async () => {
    const persona = createStore(withWatch());
    const failing = port(Promise.reject(new Error('locked')));
    await expect(
      syncFilter({ persona, vaults: noVaults, port: failing.value }),
    ).resolves.toBeUndefined();
    expect(persona.get().filterKey).toBe('');
    const working = port();
    await syncFilter({ persona, vaults: noVaults, port: working.value });
    expect(working.calls).toHaveLength(1);
  });

  it('does nothing in a build without the native filter', async () => {
    const persona = createStore(withWatch());
    await expect(syncFilter({ persona, vaults: noVaults, port: null })).resolves.toBeUndefined();
    expect(persona.get().filterKey).toBe('');
  });

  it('shares one run between callers that arrive together', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await Promise.all([
      syncFilter({ persona, vaults: noVaults, port: value }),
      syncFilter({ persona, vaults: noVaults, port: value }),
    ]);
    expect(calls).toHaveLength(1);
  });
});

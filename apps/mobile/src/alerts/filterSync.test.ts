import type { Address } from 'viem';

import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { filterEntriesOf, syncFilter } from './filterSync';
import type { FilterPort } from './installNative';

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

function port(result: Promise<string> = Promise.resolve('aW5zZXJ0cw==')) {
  const calls: { previous: string; entries: readonly { chainId: number; address: string }[] }[] =
    [];
  const value: FilterPort = {
    update: (previous, entries) => {
      calls.push({ previous, entries });
      return result;
    },
  };
  return { value, calls };
}

describe('filterEntriesOf', () => {
  it('lists the spenders and tokens this persona watches and never its vaults', () => {
    const entries = filterEntriesOf(withWatch());
    expect(entries).toEqual([
      { chainId: 84532, address: spender },
      { chainId: 84532, address: token },
    ]);
  });
});

describe('syncFilter', () => {
  it('updates the filter once for a new watch set and remembers the inserts and the set', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, port: value });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.previous).toBe('');
    expect(persona.get().filterInserts).toBe('aW5zZXJ0cw==');
    expect(persona.get().filterKey).not.toBe('');
  });

  it('passes the stored inserts back so the old share is removed', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, port: value });
    persona.set((data) => ({ ...data, balances: {} }));
    await syncFilter({ persona, port: value });
    expect(calls[1]?.previous).toBe('aW5zZXJ0cw==');
  });

  it('does nothing while the watched set is the same', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, port: value });
    await syncFilter({ persona, port: value });
    expect(calls).toHaveLength(1);
  });

  it('treats the same addresses in another case or order as the same set', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await syncFilter({ persona, port: value });
    persona.set((data) => ({
      ...data,
      balances: {
        b: {
          chainId: 84532,
          tokens: [{ token: token.toLowerCase() as Address }],
        } as unknown as PersonaData['balances'][string],
      },
    }));
    await syncFilter({ persona, port: value });
    expect(calls).toHaveLength(1);
  });

  it('runs the same way for a persona that watches nothing', async () => {
    const persona = createStore(emptyPersona);
    const { value, calls } = port();
    await syncFilter({ persona, port: value });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.entries).toEqual([]);
  });

  it('keeps the old state and tries again next time when the update fails', async () => {
    const persona = createStore(withWatch());
    const failing = port(Promise.reject(new Error('locked')));
    await expect(syncFilter({ persona, port: failing.value })).resolves.toBeUndefined();
    expect(persona.get().filterKey).toBe('');
    const working = port();
    await syncFilter({ persona, port: working.value });
    expect(working.calls).toHaveLength(1);
  });

  it('does nothing in a build without the native filter', async () => {
    const persona = createStore(withWatch());
    await expect(syncFilter({ persona, port: null })).resolves.toBeUndefined();
    expect(persona.get().filterKey).toBe('');
  });

  it('shares one run between callers that arrive together', async () => {
    const persona = createStore(withWatch());
    const { value, calls } = port();
    await Promise.all([syncFilter({ persona, port: value }), syncFilter({ persona, port: value })]);
    expect(calls).toHaveLength(1);
  });
});

import { walletIdOf } from '../../test/fakes/wallets';
import type { Wallet } from '../../modules/signer';
import type { MenuRowData } from '../components/Menu';
import { menuRowId, menuRowsOf, selectionOfRow, type AmountView } from './menuRows';
import type { VaultEntry } from './vaultEntries';

const wallet = (serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: serial === 1 ? 'Main' : `Wallet ${String(serial)}`,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
  ...overrides,
});

const vault = (overrides: Partial<VaultEntry> = {}): VaultEntry => ({
  kind: 'vault',
  vault: { chainId: 84532, safe: '0x1111111111111111111111111111111111111111' },
  name: 'My vault',
  delay: '24h',
  state: 'ready',
  owner: walletIdOf(1),
  ...overrides,
});

const usd = (text: string): AmountView => ({ kind: 'ready', text });

function rows(
  list: Wallet[],
  options: {
    selected?: number;
    vaults?: VaultEntry[];
    amounts?: Record<number, AmountView>;
    vaultAmount?: AmountView;
    offline?: boolean;
  } = {},
): MenuRowData[] {
  const selected = options.selected ?? 1;
  return menuRowsOf({
    wallets: list,
    vaults: options.vaults ?? [],
    selection: { kind: 'wallet', id: walletIdOf(selected) },
    amountOf: (entry) =>
      'canSign' in entry
        ? (options.amounts?.[Number(entry.id)] ?? { kind: 'none' })
        : (options.vaultAmount ?? { kind: 'none' }),
    offline: options.offline ?? false,
  });
}

describe('menuRowsOf', () => {
  it('lists wallets in order with amounts and marks the selected one', () => {
    const out = rows([wallet(1), wallet(2)], {
      selected: 2,
      amounts: { 1: usd('$12,480.32'), 2: usd('$48,210.07') },
    });
    expect(out.map((row) => [row.title, row.subtitle, row.selected])).toEqual([
      ['Main', '$12,480.32', false],
      ['Wallet 2', '$48,210.07', true],
    ]);
    expect(out[1]?.label).toBe('Wallet 2, $48,210.07, selected');
    expect(out[0]?.label).toBe('Main, $12,480.32, not selected');
  });

  it('adds the kind words after a middle dot', () => {
    const out = rows(
      [
        wallet(1),
        wallet(2, { kind: 'watch', canSign: false, name: 'vitalik.eth' }),
        wallet(3, { kind: 'imported' }),
      ],
      { amounts: { 2: usd('$1,204,991.60'), 3: usd('$320.00') } },
    );
    expect(out[1]?.subtitle).toBe('$1,204,991.60 \u00b7 watch only');
    expect(out[1]?.label).toBe('vitalik.eth, watch only, $1,204,991.60, not selected');
    expect(out[2]?.subtitle).toBe('$320.00 \u00b7 imported');
  });

  it('says how old a stale total is', () => {
    const out = rows([wallet(1)], {
      amounts: { 1: { kind: 'stale', text: '$12,480.32', minutes: 20 } },
    });
    expect(out[0]?.subtitle).toBe('$12,480.32 \u00b7 20 min ago');
  });

  it("says Updating while online with nothing cached, Not loaded yet offline, Couldn't load on failure", () => {
    expect(rows([wallet(1)])[0]?.subtitle).toBe('Updating...');
    expect(rows([wallet(1)], { offline: true })[0]?.subtitle).toBe('Not loaded yet');
    expect(rows([wallet(1)], { amounts: { 1: { kind: 'failed' } } })[0]?.subtitle).toBe(
      "Couldn't load",
    );
  });

  it('draws one row per owned vault after the wallets', () => {
    const out = rows([wallet(1)], { vaults: [vault()], vaultAmount: usd('$96,000.00') });
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({
      kind: 'vault',
      title: 'My vault',
      subtitle: '$96,000.00 \u00b7 24h delay',
      selected: false,
      label: 'My vault, vault, 24h delay, $96,000.00, not selected',
    });
    expect(out[1]?.address).toBeUndefined();
  });

  it('shows a vault whose setup is not finished with no amount, and one that does not match', () => {
    const out = rows([wallet(1)], {
      vaults: [
        vault({ state: 'setup_not_finished' }),
        vault({
          state: 'mismatch',
          vault: { chainId: 1, safe: '0x2222222222222222222222222222222222222222' },
        }),
      ],
    });
    expect(out[1]?.subtitle).toBe('Setup not finished');
    expect(out[2]?.subtitle).toBe("Doesn't match what was set up");
  });

  it('marks the selected vault', () => {
    const entry = vault();
    const out = menuRowsOf({
      wallets: [wallet(1)],
      vaults: [entry],
      selection: { kind: 'vault', vault: entry.vault },
      amountOf: () => ({ kind: 'none' }),
      offline: true,
    });
    expect(out.map((row) => row.selected)).toEqual([false, true]);
  });
});

describe('the wait for a total nothing cached', () => {
  const asked = (waited: 'quick' | 'updating' | 'failed') =>
    menuRowsOf({
      wallets: [wallet(1)],
      vaults: [],
      selection: { kind: 'wallet', id: walletIdOf(1) },
      amountOf: () => ({ kind: 'none' }),
      offline: false,
      waited,
    })[0];

  it("draws a skeleton line first, then Updating..., then Couldn't load", () => {
    expect(asked('quick')?.loading).toBe(true);
    expect(asked('updating')).toMatchObject({ subtitle: 'Updating...' });
    expect(asked('updating')?.loading).toBeUndefined();
    expect(asked('failed')?.subtitle).toBe("Couldn't load");
  });
});

describe('row ids', () => {
  it('round-trip to a selection', () => {
    const entry = vault();
    expect(selectionOfRow(menuRowId(wallet(2)))).toEqual({ kind: 'wallet', id: walletIdOf(2) });
    expect(selectionOfRow(menuRowId(entry))).toEqual({ kind: 'vault', vault: entry.vault });
    expect(selectionOfRow('nonsense')).toBeNull();
  });
});

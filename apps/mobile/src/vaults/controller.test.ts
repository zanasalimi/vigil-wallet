import type { Address } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains, type SupportedChain } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import type { VaultSigner } from '../signing/native';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { createVaultController, type VaultControllerDeps } from './controller';
import type { VaultCore } from './core';
import type { VaultRecord } from './types';

const owner: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const found = supportedChains.find((entry) => entry.id === 84532);
if (found === undefined) throw new Error('fixture chain missing');
const chain: SupportedChain = found;

const config = {
  chainId: 84532,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  owner,
  guardian,
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
} as const;

const record: VaultRecord = {
  config,
  guardianLabel: 'Sara',
  createdBlock: 9n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

function reader(overrides: Partial<ChainReader> = {}): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    transactionCount: () => Promise.resolve(0),
    balance: () => Promise.resolve(10n ** 18n),
    broadcast: () => Promise.resolve('0x01'),
    receipt: () => Promise.resolve({ status: 'success', blockNumber: 9n, feePaid: 1n }),
    ...overrides,
  });
}

function make(
  options: {
    core?: Partial<VaultCore>;
    persona?: PersonaData;
    outcome?: Awaited<ReturnType<VaultSigner['createVault']>>;
    balanceWei?: bigint;
  } = {},
) {
  const persona = createStore(options.persona ?? emptyPersona);
  const watched: unknown[] = [];
  const deps: VaultControllerDeps = {
    chain,
    account: { signer: { kind: 'derived', index: 0 }, address: owner, name: 'Account 1' },
    access: accessWith(
      [0, 1].map(() =>
        reader({ balance: () => Promise.resolve(options.balanceWei ?? 10n ** 18n) }),
      ),
    ),
    vaultCore: {
      ...unavailableVaultCore,
      plan: () => ({ ok: true, config, gasReserve: 5n, gasLimit: 100n }),
      verify: () => ({ kind: 'protected' }),
      ...options.core,
    },
    vaultSigner: {
      signSafeTx: () => Promise.resolve({ kind: 'unavailable' }),
      signReplaceGuardian: () => Promise.resolve({ kind: 'unavailable' }),
      createVault: () =>
        Promise.resolve(options.outcome ?? { kind: 'signed', rawTransaction: '0x02aa' }),
    },
    signer: fakeSigner({ kind: 'cancelled' }),
    persona,
    vaultQueue: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
    vaultWatch: (vault) => {
      watched.push(vault);
      return Promise.resolve(true);
    },
    randomSalt: () => `0x${'01'.repeat(32)}`,
    nowMs: () => 5_000,
  };
  return { controller: createVaultController(deps), persona, watched };
}

describe('vault controller', () => {
  it('starts with no vault when the persona has none', () => {
    expect(make().controller.state.get().stage).toEqual({ kind: 'none' });
  });

  it('opens on the stored vault', () => {
    const { controller } = make({ persona: saveVault(emptyPersona, record) });
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
    expect(controller.state.get().record).toEqual(record);
  });

  it('saves the vault and asks the server to watch it only once the chain proves it', async () => {
    const { controller, persona, watched } = make();
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'ready' });
    expect(persona.get().vaults).toHaveLength(1);
    expect(persona.get().vaults[0]?.createdBlock).toBe(9n);
    expect(persona.get().vaults[0]?.watchedAtMs).toBe(5_000);
    expect(watched).toHaveLength(1);
  });

  it('keeps nothing and shows the mismatch when the chain differs from the plan', async () => {
    const { controller, persona, watched } = make({
      core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) },
    });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(persona.get().vaults).toEqual([]);
    expect(watched).toEqual([]);
  });

  it('returns to the start with a notice when the sheet is cancelled', async () => {
    const { controller, persona } = make({ outcome: { kind: 'cancelled' } });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(controller.state.get().notice).toEqual({ kind: 'cancelled' });
    expect(persona.get().vaults).toEqual([]);
  });

  it('shows the exact shortfall when the account cannot fund the setup', async () => {
    const { controller } = make({ balanceWei: 1n });
    await controller.setup({ guardian, guardianLabel: 'Sara', cooldownHours: 24 });
    expect(controller.state.get().stage).toEqual({ kind: 'none' });
    expect(controller.state.get().notice?.kind).toBe('short-of-funds');
  });

  it('previews the guardian gas reserve from the core plan', () => {
    const { controller } = make();
    expect(controller.reserveFor(guardian, 24)).toBe(5n);
  });

  it('has no preview when the core refuses the plan', () => {
    const { controller } = make({ core: { plan: () => ({ ok: false, reason: 'same-owner' }) } });
    expect(controller.reserveFor(owner, 24)).toBeNull();
  });

  it('marks the vault tested', () => {
    const { controller, persona } = make({ persona: saveVault(emptyPersona, record) });
    controller.markTested();
    expect(persona.get().vaults[0]?.tested).toBe(true);
    expect(controller.state.get().record?.tested).toBe(true);
  });
});

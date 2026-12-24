import { markPhraseChecked, saveVault, type PersonaData } from '../store/persona';
import { signerAccount } from '../../test/fakes/wallets';
import {
  adapterDeps,
  adapterReader,
  bookOf,
  guardianBook,
  guardianKey,
  ownerBook,
  ownerKey,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { testAccount } from '../../test/fakes/services';
import { fakeSigner } from '../../test/fakes/signer';
import type { AdapterDeps } from './deps';
import { createRecoveryActions } from './recoveryActions';

jest.mock('../vaults/recovery', () => ({
  readSafeLists: jest.fn(),
  storedCandidates: jest.fn(),
  verifyRecoveryCandidate: jest.fn(),
  withDecoyCandidates: jest.fn(),
}));
jest.mock('../vaults/creationBlock', () => ({ findCreationBlock: jest.fn() }));
import { findCreationBlock } from '../vaults/creationBlock';
import {
  readSafeLists,
  storedCandidates,
  verifyRecoveryCandidate,
  withDecoyCandidates,
} from '../vaults/recovery';

const lists = jest.mocked(readSafeLists);
const stored = jest.mocked(storedCandidates);
const verify = jest.mocked(verifyRecoveryCandidate);
const decoys = jest.mocked(withDecoyCandidates);
const created = jest.mocked(findCreationBlock);

const safeB = '0x00000000000000000000000000000000000000b2' as const;
const verified = {
  kind: 'verified' as const,
  safe: safeB,
  delay: '0x00000000000000000000000000000000000000d2' as const,
  canceller: '0x00000000000000000000000000000000000000e2' as const,
  owner: testAccount.address,
  guardian: guardianKey as `0x${string}`,
  cooldownSecs: 172_800,
  evidence: ['0xaa', '0xbb'] as const,
};

function setup(extra: Partial<AdapterDeps['vault']> = {}, book = bookOf()) {
  const changed = jest.fn();
  const deps = adapterDeps({
    book,
    vault: { guardianKeyAddresses: () => Promise.resolve([guardianKey, ownerKey]), ...extra },
    deps: {
      signer: fakeSigner({ kind: 'unavailable' }, [signerAccount(2, testAccount.address)]),
    },
  });
  return { deps, changed, actions: createRecoveryActions(deps, { changed }) };
}

beforeEach(() => {
  jest.resetAllMocks();
  created.mockResolvedValue(77n);
  decoys.mockImplementation((candidates) => ({ checked: candidates, real: candidates.length }));
});

describe('guardian words', () => {
  it('passes the outcome of the signer window through', async () => {
    const { actions } = setup({ showGuardianWords: () => Promise.resolve('checked') });
    expect(await actions.guardianWords()).toBe('checked');
  });

  it('turns a throwing signer into a failure', async () => {
    const { actions } = setup({ showGuardianWords: () => Promise.reject(new Error('x')) });
    expect(await actions.guardianWords()).toBe('failed');
    expect(
      await createRecoveryActions(
        setup({ guardianWordsChecked: () => Promise.reject(new Error('x')) }).deps,
        { changed: jest.fn() },
      ).guardianWordsChecked(),
    ).toBe(false);
  });

  it('reads whether the check passed, and asks for the words only when it did not', async () => {
    const yes = setup({ guardianWordsChecked: () => Promise.resolve(true) });
    expect(await yes.actions.guardianWordsChecked()).toBe(true);
    expect(await yes.actions.restoreNeedsWords()).toBe(false);
    const no = setup({ guardianWordsChecked: () => Promise.resolve(false) });
    expect(await no.actions.restoreNeedsWords()).toBe(true);
  });

  it.each([
    ['restored', 'restored'],
    ['cancelled', 'cancelled'],
    ['guarding_active', 'guarding-active'],
    ['failed', 'failed'],
  ] as const)('maps the restore outcome %s to %s', async (answer, expected) => {
    const { actions } = setup({ restoreGuardianWords: () => Promise.resolve(answer) });
    expect(await actions.restoreGuardianWords()).toBe(expected);
  });
});

describe('migration', () => {
  it('passes when the book converted and fails closed when it did not', async () => {
    expect(await setup().actions.runMigration()).toEqual({ ok: true, value: undefined });
    expect(
      await setup({
        bookHealth: () => Promise.resolve({ status: 'conversion_failed' }),
      }).actions.runMigration(),
    ).toEqual({ ok: false, reason: 'unknown' });
    expect(
      await setup({
        bookHealth: () => Promise.resolve({ status: 'failed', reason: 'internal' }),
      }).actions.runMigration(),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('asks for the wallet phrase until it was checked', async () => {
    const { deps, actions } = setup();
    expect(await actions.migrationBackups()).toEqual({ wallet: true, guardian: false });
    deps.persona.set((persona: PersonaData) => ({
      ...persona,
      backup: { ...persona.backup, phrase: markPhraseChecked(persona.backup, 1).phrase },
    }));
    expect(await actions.migrationBackups()).toEqual({ wallet: false, guardian: false });
  });

  it('asks for the guardian words only while guarding with an unchecked set', async () => {
    const guarding = setup({ guardianWordsChecked: () => Promise.resolve(false) }, guardianBook);
    expect((await guarding.actions.migrationBackups()).guardian).toBe(true);
    const checked = setup({ guardianWordsChecked: () => Promise.resolve(true) }, guardianBook);
    expect((await checked.actions.migrationBackups()).guardian).toBe(false);
    const owner = setup({ guardianWordsChecked: () => Promise.resolve(false) }, ownerBook);
    expect((await owner.actions.migrationBackups()).guardian).toBe(false);
  });
});

describe('discovery', () => {
  function stage(deps: AdapterDeps) {
    deps.persona.set((persona) =>
      saveVault(persona, {
        config: {
          chainId: 84532,
          safe: safeB,
          delay: verified.delay,
          canceller: verified.canceller,
          owner: verified.owner,
          guardian: verified.guardian,
          cooldownSecs: 172_800,
          expirationSecs: 604_800,
        },
        guardianLabel: '',
        createdBlock: 0n,
        createdAtMs: 0,
        watchedAtMs: null,
        queuedHere: [],
        tested: true,
      }),
    );
    stored.mockReturnValue([{ chainId: 84532, safe: safeB }]);
    lists.mockResolvedValue({ owners: [testAccount.address, verified.guardian], modules: [] });
    verify.mockResolvedValue(verified);
  }

  it('lists a vault the wallet owns and pins it only after the signer asks the person', async () => {
    const recovered: unknown[] = [];
    const { deps, actions, changed } = setup({
      pairRecover: (vault, snapshot) => {
        recovered.push([vault, snapshot]);
        return Promise.resolve({ status: 'pinned' });
      },
    });
    stage(deps);
    const result = await actions.discoverVaults();
    expect(result).toEqual({
      ok: true,
      value: [
        { id: `84532:${safeB}`, role: 'owner', name: 'Vault 0x0000…00b2', network: 'Base Sepolia' },
      ],
    });
    expect(verify.mock.calls[0]?.[3]).toBe('owner');
    expect(await actions.verifyCandidate(`84532:${safeB}`)).toEqual({ ok: true, value: undefined });
    expect(recovered).toEqual([
      [
        {
          role: 'owner',
          account: 2,
          config: {
            safe: safeB,
            delay: verified.delay,
            canceller: verified.canceller,
            owner: verified.owner,
            guardian: verified.guardian,
            cooldownSecs: 172_800,
            expirationSecs: 604_800,
          },
          chainId: '84532',
          foundAt: '77',
        },
        ['0xaa', '0xbb'],
      ],
    ]);
    expect(changed).toHaveBeenCalled();
  });

  it('finds a vault by a guardian key when no wallet account is an owner', async () => {
    const { deps, actions } = setup();
    stage(deps);
    lists.mockResolvedValue({
      owners: [ownerKey, guardianKey],
      modules: [],
    });
    const result = await actions.discoverVaults();
    expect(result.ok && result.value[0]?.role).toBe('guardian');
    expect(verify.mock.calls[0]?.[3]).toBe('guardian');
  });

  it('leaves out a vault already in the book and one this wallet is not part of', async () => {
    const held = setup(
      {},
      bookOf([pairingOf()], [vaultOf({ vault: { ...vaultOf().vault, safe: safeB } })]),
    );
    stage(held.deps);
    expect(await held.actions.discoverVaults()).toEqual({ ok: true, value: [] });
    const stranger = setup();
    stage(stranger.deps);
    lists.mockResolvedValue({ owners: [safeA], modules: [] });
    expect(await stranger.actions.discoverVaults()).toEqual({ ok: true, value: [] });
  });

  it('drops the answers for decoy candidates', async () => {
    const { deps, actions } = setup();
    stage(deps);
    decoys.mockReturnValue({
      checked: [
        { chainId: 84532, safe: safeB },
        { chainId: 84532, safe: safeA },
      ],
      real: 1,
    });
    await actions.discoverVaults();
    expect(lists).toHaveBeenCalledTimes(2);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('reads every candidate at once, so a slow node does not add up across them', async () => {
    const { deps, actions } = setup();
    stage(deps);
    decoys.mockReturnValue({
      checked: [
        { chainId: 84532, safe: safeB },
        { chainId: 84532, safe: safeA },
      ],
      real: 1,
    });
    const release: (() => void)[] = [];
    lists.mockImplementation(
      () =>
        new Promise((resolve) => {
          release.push(() => {
            resolve(null);
          });
        }),
    );
    const done = actions.discoverVaults();
    for (let tick = 0; tick < 20 && release.length < 2; tick += 1) await Promise.resolve();
    expect(release).toHaveLength(2);
    release.forEach((go) => {
      go();
    });
    await done;
  });

  it('finds one vault by its scanned address when this wallet owns it', async () => {
    const { deps, actions } = setup();
    stage(deps);
    stored.mockReturnValue([]);
    const result = await actions.addVaultByAddress(safeB);
    expect(result).toEqual({
      ok: true,
      value: [
        { id: `84532:${safeB}`, role: 'owner', name: 'Vault 0x0000…00b2', network: 'Base Sepolia' },
      ],
    });
  });

  it('adds nothing for an address this wallet has no key on', async () => {
    const { deps, actions } = setup();
    stage(deps);
    lists.mockResolvedValue({ owners: [safeA], modules: [] });
    expect(await actions.addVaultByAddress(safeB)).toEqual({ ok: true, value: [] });
    expect(verify).not.toHaveBeenCalled();
  });

  it('adds nothing when the chain does not confirm the vault', async () => {
    const { deps, actions } = setup();
    stage(deps);
    verify.mockResolvedValue({ kind: 'not-a-vault' });
    expect(await actions.addVaultByAddress(safeB)).toEqual({ ok: true, value: [] });
  });

  it('refuses text that is not an address', async () => {
    const { deps, actions } = setup();
    stage(deps);
    expect(await actions.addVaultByAddress('not an address')).toEqual({
      ok: false,
      reason: 'unknown',
    });
  });

  it('is offline when nothing could be read', async () => {
    const { deps, actions } = setup();
    stage(deps);
    lists.mockResolvedValue(null);
    expect(await actions.discoverVaults()).toEqual({ ok: false, reason: 'offline' });
    const offline = { ...deps, access: { ...deps.access, signingPair: () => null } };
    expect(await createRecoveryActions(offline, { changed: jest.fn() }).discoverVaults()).toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  it('keeps the vault out when the person declines in the signer window', async () => {
    const { deps, actions } = setup({ pairRecover: () => Promise.resolve({ status: 'declined' }) });
    stage(deps);
    await actions.discoverVaults();
    expect(await actions.verifyCandidate(`84532:${safeB}`)).toEqual({
      ok: false,
      reason: 'rejected',
    });
  });

  it('forgets a dismissed vault and one it never found', async () => {
    const { deps, actions } = setup();
    stage(deps);
    await actions.discoverVaults();
    actions.dismissCandidate(`84532:${safeB}`);
    expect(await actions.verifyCandidate(`84532:${safeB}`)).toEqual({
      ok: false,
      reason: 'not-paired',
    });
  });
});

describe('restoring a vault from a handed-over frame', () => {
  const parts = ['vgp1:1/1:AA'];
  const movedConfig = {
    chainId: 84532,
    safe: safeA as `0x${string}`,
    delay: '0x00000000000000000000000000000000000000d2' as const,
    canceller: '0x00000000000000000000000000000000000000e2' as const,
    owner: ownerKey as `0x${string}`,
    guardian: guardianKey as `0x${string}`,
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  };
  const named = {
    vault: {} as never,
    owner: ownerKey as `0x${string}`,
    guardian: guardianKey as `0x${string}`,
    safe: safeA as `0x${string}`,
    calls: [{ to: safeA as `0x${string}`, data: null }],
  };
  const book = bookOf([
    pairingOf({
      role: 'guardian',
      key: { kind: 'guardian', address: guardianKey, index: 0 },
      own: guardianKey,
      peer: ownerKey,
    }),
  ]);

  function restore(options: {
    moved?: typeof named | null;
    config?: typeof movedConfig | null;
    answer?: string;
    disagree?: boolean;
  }) {
    const join = jest.fn().mockResolvedValue({
      status: 'joined',
      vault: {
        chainId: '84532',
        safe: safeA,
        delay: '',
        canceller: '',
        guardian: guardianKey,
        owner: ownerKey,
      },
    });
    const readers = [
      adapterReader('a', { code: () => Promise.resolve('0xaa') }),
      adapterReader('b', {
        code: () => Promise.resolve(options.disagree === true ? '0xbb' : '0xaa'),
      }),
    ];
    const deps = adapterDeps({
      book,
      readers,
      vault: { pairJoinMoved: join },
      deps: {
        vaultCore: {
          ...adapterDeps().vaultCore,
          movedVault: () => (options.moved === undefined ? named : options.moved),
          movedConfig: () => (options.config === undefined ? movedConfig : options.config),
        },
      },
    });
    return { join, actions: createRecoveryActions(deps, { changed: jest.fn() }) };
  }

  it('hands the frame and the agreed reads to the signer and names the owner', async () => {
    const { join, actions } = restore({});
    expect(await actions.restoreVault(parts)).toEqual({
      ok: true,
      value: { ownerName: 'Savings' },
    });
    expect(join).toHaveBeenCalledWith(expect.any(String), parts, ['0xaa']);
  });

  it('refuses a frame that names no vault', async () => {
    const { join, actions } = restore({ moved: null });
    expect(await actions.restoreVault(parts)).toEqual({ ok: false, reason: 'invalid' });
    expect(join).not.toHaveBeenCalled();
  });

  it('refuses a vault whose guardian is not this phone, or whose owner this phone never paired with', async () => {
    const other = { ...named, owner: '0x00000000000000000000000000000000000000f9' as const };
    const { join, actions } = restore({ moved: other });
    expect(await actions.restoreVault(parts)).toEqual({ ok: false, reason: 'not-paired' });
    expect(join).not.toHaveBeenCalled();
  });

  it('treats reads the two sources disagree on as offline, never as a pass', async () => {
    const { join, actions } = restore({ disagree: true });
    expect(await actions.restoreVault(parts)).toEqual({ ok: false, reason: 'offline' });
    expect(join).not.toHaveBeenCalled();
  });

  it('refuses reads that do not show the vault the frame names', async () => {
    const { join, actions } = restore({ config: null });
    expect(await actions.restoreVault(parts)).toEqual({ ok: false, reason: 'mismatch' });
    expect(join).not.toHaveBeenCalled();
  });

  it('passes the signer refusal on', async () => {
    const { join, actions } = restore({});
    join.mockResolvedValue({ status: 'failed', reason: 'expired' });
    expect(await actions.restoreVault(parts)).toEqual({ ok: false, reason: 'expired' });
  });
});

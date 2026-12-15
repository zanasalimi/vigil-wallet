import { padVaults } from '../vaults/padding';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { recoveryCopy } from '../copy/recovery';
import { duressCopy } from '../copy/duress';
import { vaultReadSlots } from '../vaults/types';
import { emptyPersona } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import type { VaultCandidate, VaultVerification } from '../wallet/native';
import { RecoveryReview } from './RecoveryReview';
import type { CameraAccess } from './VaultSources';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../approvals/useApprovals', () => ({
  useApprovals: () => ({
    state: { chains: [], revoking: new Set(), notice: null },
    controller: {},
  }),
}));

const safe = '0x52908400098527886E0F7030069857D2E4169EE7';
const guardian = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const canceller = '0x3333333333333333333333333333333333333333';
const cooldownSecs = 172_800;
const evidence = ['0x0102'] as const;
const planted = '0x4444444444444444444444444444444444444444';
const candidate: VaultCandidate = { chainId: 1, safe };
const account = {
  signer: { kind: 'derived', index: 0 },
  address: '0x1111111111111111111111111111111111111111',
  name: 'Main',
} as const;

async function show(
  services: WalletServices = testServices(),
  candidates: VaultCandidate[] = [],
  camera: CameraAccess | null = null,
) {
  services.persona.set(() => ({ ...emptyPersona, recoveryPending: true }));
  const handlers = { onFinish: jest.fn(), onApprovals: jest.fn(), onGuardian: jest.fn() };
  await render(
    <WalletProvider services={services}>
      <RecoveryReview account={account} candidates={candidates} camera={camera} {...handlers} />
    </WalletProvider>,
  );
  return { services, ...handlers };
}

function pairedServices(): WalletServices {
  const services = testServices();
  services.pairedGuardian.set({
    guardian,
    label: 'Sam',
    salt: `0x${'09'.repeat(32)}`,
    hours: 24,
  });
  return services;
}

async function next() {
  await fireEvent.press(screen.getByTestId('recovery-next'));
}

describe('RecoveryReview', () => {
  it('opens on the vault step with the review title and a step count', async () => {
    await show();
    expect(screen.getByText(recoveryCopy.title)).toBeOnTheScreen();
    expect(screen.getByText(recoveryCopy.step(1, 4))).toBeOnTheScreen();
  });

  it('says Checking… and is busy while the vault is being verified', async () => {
    const services = testServices();
    services.native = {
      ...services.native,
      verifyVault: () => new Promise(() => undefined),
    };
    await show(services, [candidate]);
    const group = screen.getByTestId('vault-checking');
    expect(group).toBeBusy();
    expect(group).toHaveProp('accessibilityLabel', recoveryCopy.vault.checking);
    expect(screen.getByText(recoveryCopy.vault.checking)).toBeOnTheScreen();
  });

  it('gives every step a header for the screen reader to land on', async () => {
    await show();
    expect(screen.getByRole('header', { name: recoveryCopy.vault.title })).toBeOnTheScreen();
    await next();
    expect(screen.getByRole('header', { name: recoveryCopy.approvals.title })).toBeOnTheScreen();
    await next();
    expect(screen.getByRole('header', { name: recoveryCopy.queue.title })).toBeOnTheScreen();
    await next();
    expect(screen.getByRole('header', { name: recoveryCopy.protections.title })).toBeOnTheScreen();
  });

  it('says it could not find a vault when there is nothing to verify', async () => {
    const services = testServices();
    services.native = {
      ...services.native,
      verifyVault: () => Promise.resolve({ kind: 'not-a-vault' }),
    };
    await show(services);
    expect(await screen.findByText(recoveryCopy.vault.missingTitle)).toBeOnTheScreen();
  });

  it('does not say a vault is missing when this build cannot check one', async () => {
    const services = testServices();
    services.native = { ...services.native, verifyVault: null };
    await show(services, [candidate]);
    expect(await screen.findByText(recoveryCopy.notChecked)).toBeOnTheScreen();
  });

  it('shows a vault only after the native check verified it', async () => {
    const services = pairedServices();
    services.native = {
      ...services.native,
      verifyVault: () =>
        Promise.resolve({
          kind: 'verified',
          owner: account.address,
          safe,
          delay: safe,
          canceller,
          cooldownSecs,
          guardian,
          evidence,
        }),
    };
    await show(services, [candidate]);
    expect(await screen.findByText(recoveryCopy.vault.found)).toBeOnTheScreen();
    expect(screen.getByText(recoveryCopy.vault.gasNote)).toBeOnTheScreen();
  });

  describe('a vault whose guardian nobody has vouched for', () => {
    const plantedServices = (): WalletServices => {
      const services = testServices();
      services.native = {
        ...services.native,
        verifyVault: () =>
          Promise.resolve({
            kind: 'verified',
            owner: account.address,
            safe,
            delay: safe,
            canceller,
            cooldownSecs,
            evidence,
            guardian: planted,
          }),
      };
      return services;
    };

    it('is not shown as protected, and shows the guardian address to check', async () => {
      await show(plantedServices(), [candidate]);
      expect(await screen.findByText(recoveryCopy.vault.unconfirmedTitle)).toBeOnTheScreen();
      expect(screen.queryByText(recoveryCopy.vault.found)).toBeNull();
      expect(screen.queryByText(recoveryCopy.vault.foundBody)).toBeNull();
      expect(screen.getByLabelText(/^Address 4444 4444/)).toBeOnTheScreen();
    });

    it('does not ask about a queued withdrawal, since the vault is not known to be theirs', async () => {
      await show(plantedServices(), [candidate]);
      await screen.findByText(recoveryCopy.vault.unconfirmedTitle);
      await next();
      await next();
      expect(screen.queryByText(recoveryCopy.queue.cancel)).toBeNull();
    });

    it('is not vouched for by a different guardian having been paired', async () => {
      const services = plantedServices();
      services.pairedGuardian.set({
        guardian,
        label: 'Sam',
        salt: `0x${'09'.repeat(32)}`,
        hours: 24,
      });
      await show(services, [candidate]);
      expect(await screen.findByText(recoveryCopy.vault.unconfirmedTitle)).toBeOnTheScreen();
    });

    it('counts as protected once the owner confirms the address', async () => {
      await show(plantedServices(), [candidate]);
      await fireEvent.press(await screen.findByText(recoveryCopy.vault.confirmGuardian));
      expect(await screen.findByText(recoveryCopy.vault.found)).toBeOnTheScreen();
      expect(screen.queryByText(recoveryCopy.vault.unconfirmedTitle)).toBeNull();
    });
  });

  it('checks each candidate against the account that was restored', async () => {
    const services = testServices();
    const verifyVault = jest.fn(() => Promise.resolve({ kind: 'not-a-vault' } as const));
    services.native = { ...services.native, verifyVault };
    await show(services, [candidate]);
    await screen.findByText(recoveryCopy.vault.missingTitle);
    expect(verifyVault).toHaveBeenCalledWith(candidate, account.address);
  });

  it('never shows a candidate the check rejected', async () => {
    const services = testServices();
    services.native = {
      ...services.native,
      verifyVault: () => Promise.resolve({ kind: 'not-a-vault' }),
    };
    await show(services, [candidate]);
    expect(await screen.findByText(recoveryCopy.vault.missingTitle)).toBeOnTheScreen();
    expect(screen.queryByText(recoveryCopy.vault.found)).toBeNull();
  });

  it('marks the vault not checked and retries when the check cannot run', async () => {
    const services = pairedServices();
    // Candidates are checked in a random order, so the first failure is tied to the real one.
    let tries = 0;
    const verifyVault = jest.fn((checked: VaultCandidate) => {
      if (checked.safe !== candidate.safe) return Promise.resolve({ kind: 'not-a-vault' } as const);
      tries += 1;
      return Promise.resolve(
        tries === 1
          ? ({ kind: 'unreadable' } as const)
          : ({
              kind: 'verified',
              owner: account.address,
              safe,
              delay: safe,
              canceller,
              cooldownSecs,
              evidence,
              guardian,
            } as const),
      );
    });
    services.native = { ...services.native, verifyVault };
    await show(services, [candidate]);
    expect(await screen.findByText(recoveryCopy.notChecked)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(recoveryCopy.retry));
    expect(await screen.findByText(recoveryCopy.vault.found)).toBeOnTheScreen();
  });

  describe('naming a vault by hand', () => {
    const typed = '0x52908400098527886e0f7030069857d2e4169ee7';
    const pasteAndCheck = async () => {
      await fireEvent.press(await screen.findByText(recoveryCopy.vault.pasteAddress));
      await fireEvent.changeText(screen.getByLabelText(recoveryCopy.vault.addressLabel), typed);
      await fireEvent.press(screen.getByText(recoveryCopy.vault.checkAddress));
    };
    const servicesAnswering = (answer: VaultVerification): WalletServices => {
      const services = pairedServices();
      services.native = {
        ...services.native,
        verifyVault: (found) =>
          Promise.resolve(found.safe.toLowerCase() === typed ? answer : { kind: 'not-a-vault' }),
      };
      return services;
    };

    it('offers the scan and the paste when no vault was found', async () => {
      await show(servicesAnswering({ kind: 'not-a-vault' }), [], {
        permission: 'granted',
        onRequestPermission: jest.fn(),
        renderCamera: () => null,
      });
      expect(await screen.findByText(recoveryCopy.vault.scanCode)).toBeOnTheScreen();
      expect(screen.getByText(recoveryCopy.vault.pasteAddress)).toBeOnTheScreen();
    });

    it('verifies a pasted address like any candidate, and shows the vault when it checks out', async () => {
      const services = servicesAnswering({
        kind: 'verified',
        owner: account.address,
        safe,
        delay: safe,
        canceller,
        cooldownSecs,
        evidence,
        guardian,
      });
      await show(services);
      await pasteAndCheck();
      expect(await screen.findByText(recoveryCopy.vault.found)).toBeOnTheScreen();
      expect(services.persona.get().vaults).toHaveLength(1);
    });

    it('asks the owner to confirm the guardian of a vault it found that way', async () => {
      const services = servicesAnswering({
        kind: 'verified',
        owner: account.address,
        safe,
        delay: safe,
        canceller,
        cooldownSecs,
        evidence,
        guardian: planted,
      });
      await show(services);
      await pasteAndCheck();
      expect(await screen.findByText(recoveryCopy.vault.unconfirmedTitle)).toBeOnTheScreen();
      expect(services.persona.get().vaults).toEqual([]);
    });

    it('stays at "not found" for an address that is not a vault of this account', async () => {
      const services = servicesAnswering({ kind: 'not-a-vault' });
      await show(services);
      await pasteAndCheck();
      await screen.findByText(recoveryCopy.vault.missingTitle);
      expect(services.persona.get().vaults).toEqual([]);
    });

    it('says not checked, with Retry, when the chain cannot be reached', async () => {
      await show(servicesAnswering({ kind: 'unreadable' }));
      await pasteAndCheck();
      await screen.findByText(recoveryCopy.notChecked);
    });

    it('still checks the same number of addresses with one added', async () => {
      const services = pairedServices();
      const verifyVault = jest.fn(() => Promise.resolve({ kind: 'not-a-vault' } as const));
      services.native = { ...services.native, verifyVault };
      await show(services);
      await screen.findByText(recoveryCopy.vault.missingTitle);
      verifyVault.mockClear();
      await pasteAndCheck();
      await screen.findByText(recoveryCopy.vault.missingTitle);
      expect(verifyVault.mock.calls.length).toBe(vaultReadSlots);
    });
  });

  describe('discovery reads', () => {
    const decoy = (call: readonly unknown[]): boolean =>
      padVaults(84532).some((pad) => pad.safe === (call[0] as VaultCandidate).safe);

    it('checks the same number of candidates whether the persona has none or one', async () => {
      const counts: number[] = [];
      for (const list of [[], [candidate]]) {
        const services = testServices();
        const verifyVault = jest.fn(() => Promise.resolve({ kind: 'not-a-vault' } as const));
        services.native = { ...services.native, verifyVault };
        await show(services, list);
        await screen.findByText(recoveryCopy.vault.missingTitle);
        counts.push(verifyVault.mock.calls.length);
      }
      expect(counts).toEqual([vaultReadSlots, vaultReadSlots]);
    });

    it('pads with decoys that name no vault and ignores what they answer', async () => {
      const services = testServices();
      const verifyVault = jest.fn(() =>
        Promise.resolve({
          kind: 'verified',
          owner: account.address,
          safe,
          delay: safe,
          canceller,
          cooldownSecs,
          evidence,
          guardian,
        } as const),
      );
      services.native = { ...services.native, verifyVault };
      await show(services, []);
      expect(await screen.findByText(recoveryCopy.vault.missingTitle)).toBeOnTheScreen();
      expect(verifyVault.mock.calls.every(decoy)).toBe(true);
      expect(services.persona.get().vaults).toEqual([]);
    });

    it('says it could not check when nothing can be reached, with no candidate at all', async () => {
      const services = testServices();
      services.native = {
        ...services.native,
        verifyVault: () => Promise.resolve({ kind: 'unreadable' }),
      };
      await show(services, []);
      expect(await screen.findByText(recoveryCopy.notChecked)).toBeOnTheScreen();
    });
  });

  describe('a vault that was found', () => {
    const verifiedServices = (guardianFound: string): WalletServices => {
      const services = pairedServices();
      services.native = {
        ...services.native,
        verifyVault: (found) =>
          Promise.resolve(
            found.safe === safe
              ? {
                  kind: 'verified',
                  owner: account.address,
                  safe,
                  delay: safe,
                  canceller,
                  cooldownSecs,
                  evidence,
                  guardian: guardianFound as typeof guardian,
                }
              : { kind: 'not-a-vault' },
          ),
      };
      return services;
    };

    it('is kept and watched once its guardian is vouched for', async () => {
      const services = verifiedServices(guardian);
      await show(services, [candidate]);
      await screen.findByText(recoveryCopy.vault.found);
      const [record] = services.persona.get().vaults;
      expect(record?.config).toMatchObject({
        chainId: 1,
        safe,
        delay: safe,
        canceller,
        owner: account.address,
        guardian,
        cooldownSecs,
      });
      expect(record?.watchedAtMs).toBeNull();
    });

    it('is not kept while its guardian is unconfirmed, and is kept after the owner confirms', async () => {
      const services = verifiedServices(planted);
      await show(services, [candidate]);
      await fireEvent.press(await screen.findByText(recoveryCopy.vault.confirmGuardian));
      await screen.findByText(recoveryCopy.vault.found);
      expect(services.persona.get().vaults).toHaveLength(1);
    });

    it('is pinned by the signer from the reads and the account index, never from an owner the app names', async () => {
      const vault = fakeVault();
      const services = verifiedServices(planted);
      services.vault = vault;
      await show(services, [candidate]);
      await fireEvent.press(await screen.findByText(recoveryCopy.vault.confirmGuardian));
      await screen.findByText(recoveryCopy.vault.found);
      expect(vault.recovered).toEqual([
        {
          chainId: '1',
          account: 0,
          vault: { safe, delay: safe, canceller, guardian: planted, cooldownSecs },
        },
      ]);
    });

    it('is not kept when the user does not vouch for the address in the signer window', async () => {
      const services = verifiedServices(planted);
      services.vault = fakeVault({ recover: { status: 'declined' } });
      await show(services, [candidate]);
      await fireEvent.press(await screen.findByText(recoveryCopy.vault.confirmGuardian));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByText(recoveryCopy.vault.unconfirmedTitle)).toBeOnTheScreen();
      expect(services.persona.get().vaults).toEqual([]);
    });

    it('is not kept when the signer refuses the reads, even for the guardian that was paired', async () => {
      const services = verifiedServices(guardian);
      services.vault = fakeVault({ recover: { status: 'failed', reason: 'plan_mismatch' } });
      await show(services, [candidate]);
      expect(await screen.findByText(recoveryCopy.vault.unconfirmedTitle)).toBeOnTheScreen();
      expect(services.persona.get().vaults).toEqual([]);
    });

    it('stays out of the persona while unconfirmed', async () => {
      const services = verifiedServices(planted);
      await show(services, [candidate]);
      await screen.findByText(recoveryCopy.vault.unconfirmedTitle);
      expect(services.persona.get().vaults).toEqual([]);
    });
  });

  it('walks the four steps and clears the pending flag at the end', async () => {
    const { services, onFinish } = await show();
    await next();
    expect(screen.getByText(recoveryCopy.approvals.title)).toBeOnTheScreen();
    expect(screen.getByText(recoveryCopy.approvals.clear)).toBeOnTheScreen();
    await next();
    expect(screen.getByText(recoveryCopy.queue.title)).toBeOnTheScreen();
    expect(screen.getByText(recoveryCopy.queue.empty)).toBeOnTheScreen();
    await next();
    expect(screen.getByText(recoveryCopy.protections.advice)).toBeOnTheScreen();
    expect(services.persona.get().recoveryPending).toBe(true);
    await fireEvent.press(screen.getByTestId('recovery-next'));
    expect(services.persona.get().recoveryPending).toBe(false);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('lets every step be skipped', async () => {
    const { onFinish } = await show();
    for (let step = 0; step < 3; step += 1) {
      await fireEvent.press(screen.getByTestId('recovery-skip'));
    }
    await fireEvent.press(screen.getByTestId('recovery-next'));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('points at the guardian for a verified vault and sends the user there', async () => {
    const services = pairedServices();
    services.native = {
      ...services.native,
      verifyVault: () =>
        Promise.resolve({
          kind: 'verified',
          owner: account.address,
          safe,
          delay: safe,
          canceller,
          cooldownSecs,
          guardian,
          evidence,
        }),
    };
    const { onGuardian } = await show(services, [candidate]);
    await screen.findByText(recoveryCopy.vault.found);
    await next();
    await next();
    await fireEvent.press(screen.getByText(recoveryCopy.queue.cancel));
    expect(onGuardian).toHaveBeenCalledTimes(1);
  });

  it('does not offer the duress PIN again when one was set during this setup', async () => {
    const services = testServices({ vault: fakeVault() });
    await show(services);
    services.persona.set((data) => ({ ...data, duressSet: true }));
    await next();
    await next();
    await next();
    expect(screen.queryByText(recoveryCopy.protections.duressTitle)).toBeNull();
  });

  it('offers it and runs the setup when none was set during this setup', async () => {
    const vault = fakeVault();
    const services = testServices({ vault });
    await show(services);
    await next();
    await next();
    await next();
    expect(await screen.findByText(recoveryCopy.protections.duressTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(recoveryCopy.protections.duressNow));
    await fireEvent.press(await screen.findByText(duressCopy.explainerContinue));
    await act(async () => {
      await Promise.resolve();
    });
    expect(vault.calls).toContain('setSecondPassword');
  });
});

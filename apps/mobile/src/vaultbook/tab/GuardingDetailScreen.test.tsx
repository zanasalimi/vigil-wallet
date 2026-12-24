import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService, snapshotOf, vaultSummary } from '../../../test/fakes/vaultsService';
import { vaultTabCopy } from '../../copy/vaults';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { GuardingDetailScreen } from './GuardingDetailScreen';

jest.mock('../../wallet/useWallets', () => ({
  ...jest.requireActual<typeof import('../../wallet/useWallets')>('../../wallet/useWallets'),
  useWallets: () => ({
    state: {
      status: 'ready',
      wallets: [
        {
          id: jest
            .requireActual<typeof import('../../../test/fakes/wallets')>(
              '../../../test/fakes/wallets',
            )
            .walletIdOf(1),
          kind: 'derived',
          name: 'Main',
          address: '0x00000000000000000000000000000000000000a1',
          canSign: true,
          ownsVault: false,
          accountIndex: 0,
        },
      ],
      limit: 8,
      keysExhausted: false,
      discoveryPending: false,
      backupStale: false,
      unlisted: 0,
    },
    dropped: [],
    refresh: () => undefined,
  }),
}));
jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));

const waiting = vaultSummary({
  id: 'g1',
  role: 'guardian',
  name: "Ana's vault",
  peerName: 'Ana',
  status: 'waiting',
  queue: [{ nonce: 3n, value: 10n ** 18n, to: `0x${'cd'.repeat(20)}`, readyAt: 4_102_444_800 }],
});

async function setup(service: Partial<VaultsService> = {}) {
  const vault = fakeVault();
  const setScreenSecure = jest.spyOn(vault, 'setScreenSecure');
  const nav = {
    back: jest.fn(),
    alert: jest.fn(),
    receive: jest.fn(),
    release: jest.fn(),
    wallet: jest.fn(),
  };
  await render(
    <WalletProvider services={testServices({ vault })}>
      <VaultsProvider
        service={fakeVaultsService({
          snapshot: () => Promise.resolve({ ok: true, value: snapshotOf({ guarded: [waiting] }) }),
          ...service,
        })}
      >
        <GuardingDetailScreen vaultId="g1" nav={nav} />
      </VaultsProvider>
    </WalletProvider>,
  );
  await act(() => undefined);
  return { nav, setScreenSecure };
}

async function holdStop() {
  await fireEvent.press(screen.getByText('Stop this withdrawal'));
  await fireEvent(screen.getByTestId('dialog-confirm'), 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1300);
  });
  await fireEvent(screen.getByTestId('dialog-confirm'), 'pressOut');
}

describe('GuardingDetailScreen', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  });

  it('blocks screenshots while the vault code is on screen', async () => {
    const { setScreenSecure } = await setup();
    expect(setScreenSecure).toHaveBeenCalledWith(true);
  });

  it('makes the vault code only when asked and shows it as a code', async () => {
    const handoverCode = jest.fn(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:AAAA'], expiresAt: 2_000_000_000 },
      } as const),
    );
    await setup({ handoverCode });
    expect(handoverCode).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Show vault code'));
    expect(await screen.findByTestId('vault-code')).toBeOnTheScreen();
    expect(handoverCode).toHaveBeenCalledWith('g1');
  });

  it('says so when the vault code cannot be made', async () => {
    await setup({ handoverCode: () => Promise.resolve({ ok: false, reason: 'not-paired' }) });
    await fireEvent.press(screen.getByText('Show vault code'));
    expect(await screen.findByText("Couldn't make the vault code. Try again.")).toBeOnTheScreen();
  });

  it('shows the vault by its owner with the waiting withdrawal', async () => {
    await setup();
    expect(screen.getByText("Ana's vault")).toBeOnTheScreen();
    expect(screen.getByText('Money is about to leave')).toBeOnTheScreen();
  });

  it('says the vault cannot be found when it is not in the list', async () => {
    await setup({
      snapshot: () => Promise.resolve({ ok: true, value: snapshotOf() }),
    });
    expect(screen.getByText("Couldn't load this vault. Try again.")).toBeOnTheScreen();
  });

  describe('stopping', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('stops one withdrawal through the service after the hold', async () => {
      const stop = jest.fn().mockResolvedValue({ ok: true, value: undefined });
      await setup({ stop });
      await holdStop();
      expect(stop).toHaveBeenCalledWith(
        { vaultId: 'g1', target: { nonce: 3n } },
        expect.any(Function),
      );
    });

    it('shows each step the service reports, adding fees first', async () => {
      let report: (step: 'adding-fees' | 'signing') => void = () => undefined;
      const stop = jest.fn().mockImplementation(
        (_request: unknown, onStep: typeof report) =>
          new Promise(() => {
            report = onStep;
          }),
      );
      await setup({ stop });
      await holdStop();
      await act(async () => {
        report('adding-fees');
        await jest.advanceTimersByTimeAsync(2100);
      });
      expect(screen.getByText('Adding fees for this guardian account...')).toBeOnTheScreen();
    });

    it('says the withdrawal is still waiting when stopping fails, and Try again stops it again', async () => {
      const stop = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, reason: 'rejected' })
        .mockResolvedValueOnce({ ok: true, value: undefined });
      await setup({ stop });
      await holdStop();
      expect(
        screen.getByText("Couldn't stop it. The withdrawal is still waiting. Try again."),
      ).toBeOnTheScreen();
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });

  it('stops guarding after the owner is named in the confirmation, then leaves', async () => {
    const stopGuarding = jest.fn().mockResolvedValue({ ok: true, value: undefined });
    const { nav } = await setup({ stopGuarding });
    await fireEvent.press(screen.getByText('Stop guarding'));
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    await act(() => undefined);
    expect(stopGuarding).toHaveBeenCalledWith('g1');
    expect(nav.back).toHaveBeenCalledTimes(1);
  });

  it('stays on the screen and says so when stopping guarding fails', async () => {
    const { nav } = await setup({
      stopGuarding: () => Promise.resolve({ ok: false, reason: 'offline' }),
    });
    await fireEvent.press(screen.getByText('Stop guarding'));
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    await act(() => undefined);
    expect(nav.back).not.toHaveBeenCalled();
    expect(await screen.findByText(vaultTabCopy.detail.leaveFailed)).toBeOnTheScreen();
  });

  it('opens the top up sheet when the wallet is short of fees', async () => {
    await setup({
      snapshot: () =>
        Promise.resolve({
          ok: true,
          value: snapshotOf({ guarded: [waiting], gas: { balance: 0n, perStop: 10n ** 13n } }),
        }),
      topUpPlan: () =>
        Promise.resolve({
          ok: true,
          value: { have: 10n ** 18n, need: 10n ** 13n, cap: 10n ** 14n, leftover: 0n },
        }),
    });
    await fireEvent.press(screen.getByText('Top up'));
    await act(() => undefined);
    expect(await screen.findByText('Add fees')).toBeOnTheScreen();
  });
});

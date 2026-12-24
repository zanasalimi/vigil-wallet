import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { applyDrafts } from '../../alerts/state';
import { emptyAlerts } from '../../alerts/types';
import { alertsCopy } from '../../copy/alerts';
import { vaultTabCopy } from '../../copy/vaults';
import { testnet, vaultSummary } from '../../../test/fakes/vaultsService';
import { GuardingDetailView, type GuardingDetailViewProps } from './GuardingDetailView';

jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));

const now = 100_000;
const hour = 3600;
const ana = (extra = {}) =>
  vaultSummary({ id: 'g1', role: 'guardian', name: "Ana's vault", peerName: 'Ana', ...extra });
const item = (nonce: bigint, left: number) => ({
  nonce,
  value: 2n * 10n ** 18n,
  to: `0x${'cd'.repeat(20)}`,
  readyAt: now + left,
});

async function setup(overrides: Partial<GuardingDetailViewProps> = {}) {
  const props: GuardingDetailViewProps = {
    stage: { kind: 'ready', vault: ana() },
    network: testnet,
    gas: { balance: 10n ** 16n, perStop: 10n ** 13n },
    offline: false,
    checkedAt: now - 60,
    now,
    ios: false,
    stop: { kind: 'idle' },
    code: { kind: 'hidden' },
    onShowCode: jest.fn(),
    onShare: jest.fn(),
    onRelease: jest.fn(),
    onStop: jest.fn(),
    onTopUp: jest.fn(),
    onStopGuarding: jest.fn(),
    onRemove: jest.fn(),
    onKeepWaiting: jest.fn(),
    onRetry: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  };
  const view = await render(<GuardingDetailView {...props} />);
  return { props, ...view };
}

async function hold(testID: string) {
  await fireEvent(screen.getByTestId(testID), 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1300);
  });
  await fireEvent(screen.getByTestId(testID), 'pressOut');
}

describe('GuardingDetailView, open alert', () => {
  it('says the vault settings changed and opens the alert', async () => {
    const [alert] = applyDrafts(
      emptyAlerts,
      [
        {
          key: 'vault_config_changed|84532|0xv|1',
          kind: 'vault_config_changed',
          level: 'caution',
          chainId: 84532,
          address: '0x1111111111111111111111111111111111111111',
          role: 'vault',
          nonce: '1',
          flagId: '1',
          blockNumber: 1n,
          facts: {},
          count: 1,
        },
      ],
      1000,
    ).data.items;
    const onOpenAlert = jest.fn();
    await setup({ ...(alert === undefined ? {} : { alert }), onOpenAlert });
    expect(screen.getByText(alertsCopy.vault.configTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.newAlert.view));
    expect(onOpenAlert).toHaveBeenCalledWith('vault_config_changed|84532|0xv|1');
  });
});

describe('GuardingDetailView', () => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  });

  it('names the vault by its owner with a Guardian chip', async () => {
    await setup();
    expect(screen.getByText("Ana's vault")).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
  });

  describe('queue', () => {
    it('says nothing is waiting and that an alert will come', async () => {
      await setup();
      expect(screen.getByText('Nothing waiting')).toBeOnTheScreen();
      expect(
        screen.getByText('If Ana starts a withdrawal, it shows here and you get an alert.'),
      ).toBeOnTheScreen();
    });

    it('lists a waiting withdrawal with amount, destination and time left', async () => {
      await setup({
        stage: { kind: 'ready', vault: ana({ status: 'waiting', queue: [item(3n, 31 * hour)] }) },
      });
      expect(screen.getByText('Money is about to leave')).toBeOnTheScreen();
      expect(screen.getByText('2 ETH')).toBeOnTheScreen();
      expect(screen.getByText('0xcdcd…cdcd')).toBeOnTheScreen();
      expect(screen.getByText('31h left')).toBeOnTheScreen();
      expect(screen.queryByText('Stop all withdrawals')).toBeNull();
    });

    it('offers Stop all only when two or more wait', async () => {
      const queue = [item(3n, hour), item(4n, 2 * hour)];
      await setup({ stage: { kind: 'ready', vault: ana({ status: 'waiting', queue }) } });
      expect(screen.getAllByText('Stop this withdrawal')).toHaveLength(2);
      expect(screen.getByText('Stop all withdrawals')).toBeOnTheScreen();
    });
  });

  describe('stopping', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('asks for a hold before it stops one withdrawal', async () => {
      const { props } = await setup({
        stage: { kind: 'ready', vault: ana({ status: 'waiting', queue: [item(3n, hour)] }) },
      });
      await fireEvent.press(screen.getByText('Stop this withdrawal'));
      expect(props.onStop).not.toHaveBeenCalled();
      await hold('dialog-confirm');
      expect(props.onStop).toHaveBeenCalledWith({ nonce: 3n });
    });

    it('stops all of them after a hold', async () => {
      const queue = [item(3n, hour), item(4n, 2 * hour)];
      const { props } = await setup({
        stage: { kind: 'ready', vault: ana({ status: 'waiting', queue }) },
      });
      await fireEvent.press(screen.getByText('Stop all withdrawals'));
      await hold('dialog-confirm');
      expect(props.onStop).toHaveBeenCalledWith('all');
    });

    it('cancelling the hold dialog stops nothing', async () => {
      const { props } = await setup({
        stage: { kind: 'ready', vault: ana({ status: 'waiting', queue: [item(3n, hour)] }) },
      });
      await fireEvent.press(screen.getByText('Stop this withdrawal'));
      await fireEvent.press(screen.getByTestId('dialog-cancel'));
      expect(props.onStop).not.toHaveBeenCalled();
    });
  });

  describe('stop progress', () => {
    const waiting = {
      kind: 'ready',
      vault: ana({ status: 'waiting', queue: [item(3n, hour)] }),
    } as const;

    it('says it is adding fees first', async () => {
      await setup({
        stage: waiting,
        stop: { kind: 'running', step: 'adding-fees', phase: 'explain' },
      });
      expect(screen.getByText('Adding fees for this guardian account...')).toBeOnTheScreen();
    });

    it('says it is stopping, then waiting for the network', async () => {
      await setup({ stage: waiting, stop: { kind: 'running', step: 'signing', phase: 'explain' } });
      expect(screen.getByText('Stopping the withdrawal...')).toBeOnTheScreen();
    });

    it('reassures when it is stuck and offers Keep waiting and Try again', async () => {
      const { props } = await setup({
        stage: waiting,
        stop: { kind: 'running', step: 'sending', phase: 'stuck' },
      });
      expect(
        screen.getByText('Still trying. The withdrawal is still waiting, so there is time.'),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Keep waiting'));
      await fireEvent.press(screen.getByText('Try again'));
      expect(props.onKeepWaiting).toHaveBeenCalledTimes(1);
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    });

    it('says the withdrawal is still waiting after a failure', async () => {
      await setup({ stage: waiting, stop: { kind: 'failed' } });
      expect(
        screen.getByText("Couldn't stop it. The withdrawal is still waiting. Try again."),
      ).toBeOnTheScreen();
    });

    it('disables the stop buttons while one is running', async () => {
      const { props } = await setup({
        stage: waiting,
        stop: { kind: 'running', step: 'signing', phase: 'working' },
      });
      await fireEvent.press(screen.getByText('Stop this withdrawal'));
      expect(props.onStop).not.toHaveBeenCalled();
    });
  });

  describe('fees', () => {
    it('says stopping uses a small fee from this wallet', async () => {
      await setup();
      expect(
        screen.getByText('Stopping uses a small network fee from this wallet.'),
      ).toBeOnTheScreen();
    });

    it('says how much more is needed and offers Top up', async () => {
      const { props } = await setup({ gas: { balance: 0n, perStop: 2n * 10n ** 13n } });
      expect(
        screen.getByText('This wallet needs about 0.00002 ETH more to stop a withdrawal.'),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Top up'));
      expect(props.onTopUp).toHaveBeenCalledTimes(1);
    });
  });

  describe('details and leaving', () => {
    it('shows who owns it and makes the vault code on request', async () => {
      const { props } = await setup();
      expect(screen.getByText('Owner')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Show vault code'));
      expect(props.onShowCode).toHaveBeenCalledTimes(1);
    });

    it('shows the vault code once it is made', async () => {
      await setup({ code: { kind: 'ready', parts: ['vgp1:1/1:AAAA'] } });
      expect(screen.getByTestId('vault-code')).toBeOnTheScreen();
      expect(screen.queryByText('Show vault code')).toBeNull();
    });

    it('says when the vault code could not be made', async () => {
      await setup({ code: { kind: 'failed' } });
      expect(screen.getByText("Couldn't make the vault code. Try again.")).toBeOnTheScreen();
    });

    it('opens the release screen for a withdrawal the owner asks to release', async () => {
      const { props } = await setup();
      await fireEvent.press(screen.getByText('Release a withdrawal'));
      expect(props.onRelease).toHaveBeenCalledTimes(1);
    });

    it('confirms before it stops guarding and names the owner', async () => {
      const { props } = await setup();
      await fireEvent.press(screen.getByText('Stop guarding'));
      expect(screen.getByText("Stop guarding Ana's vault?")).toBeOnTheScreen();
      expect(screen.getByText(vaultTabCopy.detail.leaveBody('Ana'))).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('dialog-confirm'));
      expect(props.onStopGuarding).toHaveBeenCalledTimes(1);
    });

    it('says when stopping guarding did not go through', async () => {
      await setup({ leaveFailed: true });
      expect(screen.getByText(vaultTabCopy.detail.leaveFailed)).toBeOnTheScreen();
    });

    it('says nothing about leaving before it is tried', async () => {
      await setup();
      expect(screen.queryByText(vaultTabCopy.detail.leaveFailed)).toBeNull();
    });
  });

  describe('other states', () => {
    it('is read-only offline and says what it last saw', async () => {
      const { props } = await setup({
        offline: true,
        checkedAt: now - 300,
        stage: { kind: 'ready', vault: ana({ status: 'waiting', queue: [item(3n, hour)] }) },
      });
      expect(
        screen.getByText(
          "Showing what we saw 5 min ago. You can't stop a withdrawal without a connection.",
        ),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Stop this withdrawal'));
      expect(props.onStop).not.toHaveBeenCalled();
    });

    it('says it waits for the owner to finish pairing', async () => {
      await setup({ stage: { kind: 'ready', vault: ana({ status: 'waiting-to-join' }) } });
      expect(screen.getByText('Waiting for Ana to finish pairing.')).toBeOnTheScreen();
    });

    it('warns not to rely on a vault that does not match', async () => {
      await setup({ stage: { kind: 'ready', vault: ana({ status: 'mismatch' }) } });
      expect(
        screen.getByText("This vault doesn't match what Ana set up. Don't rely on it."),
      ).toBeOnTheScreen();
    });

    it('says the owner replaced this phone and offers Remove', async () => {
      const { props } = await setup({
        stage: { kind: 'ready', vault: ana({ status: 'replaced' }) },
      });
      expect(screen.getByText('Ana replaced you as guardian.')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Remove'));
      expect(props.onRemove).toHaveBeenCalledTimes(1);
    });

    it('shows a skeleton while loading', async () => {
      await setup({ stage: { kind: 'loading' } });
      expect(screen.getByTestId('detail-skeleton')).toBeOnTheScreen();
    });

    it('shows a plain error with Try again', async () => {
      const { props } = await setup({ stage: { kind: 'error' } });
      expect(screen.getByText("Couldn't load this vault. Try again.")).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Try again'));
      expect(props.onRetry).toHaveBeenCalledTimes(1);
    });

    it('carries the iPhone delay footnote on iOS only', async () => {
      await setup({ ios: true });
      expect(screen.getByTestId('ios-delay-note')).toBeOnTheScreen();
    });

    it('has no delay footnote on Android', async () => {
      await setup({ ios: false });
      expect(screen.queryByTestId('ios-delay-note')).toBeNull();
    });
  });
});

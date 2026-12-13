import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { Address } from 'viem';

import { copy } from '../copy/copy';
import type { VaultState } from '../vaults/controller';
import type { ClosedItem, QueueItem } from '../vaults/queue';
import type { VaultRecord } from '../vaults/types';
import { VaultView, type VaultViewProps } from './VaultView';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const own: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe: '0x1111111111111111111111111111111111111111',
    delay: '0x2222222222222222222222222222222222222222',
    canceller: '0x3333333333333333333333333333333333333333',
    owner: own,
    guardian,
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Sara',
  createdBlock: 9n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: true,
};

function item(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    nonce: 5n,
    fields: {
      to: '0x4444444444444444444444444444444444444444',
      value: 1_500_000_000_000_000_000n,
      data: '0x',
      operation: 0,
    },
    txHash: '0x01',
    queuedAt: 1_000n,
    unlocksAt: 1_000n + 172_800n,
    expiresAt: null,
    status: 'cooling',
    executable: false,
    foreign: false,
    ...overrides,
  };
}

const delayState = {
  txNonce: 5n,
  queueNonce: 6n,
  cooldown: 172_800n,
  expiration: 604_800n,
  headTimestamp: 1_000n + 3_600n,
};

function ready(overrides: Partial<VaultState> = {}): VaultState {
  return {
    stage: { kind: 'ready' },
    record,
    queue: {
      kind: 'ok',
      state: delayState,
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: [],
      historyComplete: true,
    },
    loading: false,
    busy: false,
    guardianBalance: 10n ** 18n,
    guardianGasFloor: 3n,
    notice: null,
    ...overrides,
  };
}

function props(state: VaultState, overrides: Partial<VaultViewProps> = {}): VaultViewProps {
  return {
    state,
    supported: true,
    defaultHours: 48,
    network: 'Base Sepolia',
    symbol: 'ETH',
    decimals: 18,
    topUpWei: 500_000_000_000_000n,
    ownAddress: own,
    reserveFor: () => 500_000_000_000_000n,
    onCreate: jest.fn(),
    onPair: jest.fn(),
    onRefresh: jest.fn(),
    onQueue: jest.fn(),
    onRelease: jest.fn(),
    onReplace: jest.fn(),
    onShowHandover: jest.fn(),
    onExecute: jest.fn(),
    onClearExpired: jest.fn(),
    onTopUp: jest.fn(),
    onMarkTested: jest.fn(),
    onCopyAddress: jest.fn(),
    onDismissNotice: jest.fn(),
    onReset: jest.fn(),
    onRecheck: jest.fn(),
    backedUp: true,
    hasFeeBalance: true,
    onBackUp: jest.fn(),
    onReceive: jest.fn(),
    ...overrides,
  };
}

const none: VaultState = {
  stage: { kind: 'none' },
  record: null,
  queue: null,
  loading: false,
  busy: false,
  guardianBalance: null,
  guardianGasFloor: null,
  notice: null,
};

describe('vault view withdrawal with the guardian', () => {
  it('opens it from the dashboard and says what it does', async () => {
    const onRelease = jest.fn();
    await render(<VaultView {...props(ready(), { onRelease })} />);
    expect(screen.getByText(copy.release.openNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('vault-release'));
    expect(onRelease).toHaveBeenCalledTimes(1);
  });
});

describe('vault view guardian replacement', () => {
  it('offers it on the dashboard, says what it needs, and opens it', async () => {
    const onReplace = jest.fn();
    await render(<VaultView {...props(ready(), { onReplace })} />);
    expect(screen.getByText(copy.replaceGuardian.openNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('vault-replace'));
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it('says what a lost guardian means and where the way out is', async () => {
    await render(<VaultView {...props(ready())} />);
    expect(screen.getByTestId('vault-guardian-lost')).toHaveTextContent(
      `${copy.guardianMode.lostTitle}. ${copy.guardianMode.lostBody}`,
    );
  });
});

describe('vault view with a guardian that has not joined', () => {
  const pending = (): VaultState => ready({ record: { ...record, handoverPending: true } });

  it('offers the vault code and does not call the vault protected', async () => {
    const onShowHandover = jest.fn();
    await render(<VaultView {...props(pending(), { onShowHandover })} />);
    expect(screen.getByText(copy.replaceGuardian.handoverPendingBody('Sara'))).toBeOnTheScreen();
    expect(screen.getByText(copy.replaceGuardian.handoverPendingLabel('Sara'))).toBeOnTheScreen();
    expect(screen.queryByText(copy.vault.protectedLabel(48))).toBeNull();
    await fireEvent.press(screen.getByText(copy.replaceGuardian.showHandover));
    expect(onShowHandover).toHaveBeenCalledTimes(1);
  });

  it('says nothing about it once the guardian has joined', async () => {
    await render(
      <VaultView {...props(ready({ record: { ...record, handoverPending: false } }))} />,
    );
    expect(screen.queryByTestId('vault-handover-pending')).toBeNull();
    expect(screen.getByText(copy.vault.protectedLabel(48))).toBeOnTheScreen();
  });
});

describe('vault view without a vault', () => {
  it('explains the vault in three steps before asking for anything', async () => {
    await render(<VaultView {...props(none)} />);
    expect(screen.getByText(copy.vault.explainer[0].title)).toBeTruthy();
    expect(screen.getByText(copy.vault.explainer[1].body(48))).toBeTruthy();
    expect(screen.getByText(copy.vault.explainer[2].body('ETH'))).toBeTruthy();
  });

  it('says vaults are unavailable on a network that is not the demo one', async () => {
    await render(<VaultView {...props(none, { supported: false })} />);
    expect(screen.getByText(copy.vault.unsupportedTitle)).toBeTruthy();
    expect(screen.queryByTestId('vault-set-up')).toBeNull();
  });

  it('shows the prerequisites before the form and holds the form back while one fails', async () => {
    const onBackUp = jest.fn();
    await render(<VaultView {...props(none, { backedUp: false, onBackUp })} />);
    await fireEvent.press(screen.getByTestId('vault-set-up'));
    expect(screen.getByTestId('vault-prerequisites')).toBeOnTheScreen();
    expect(screen.queryByTestId('vault-setup')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
    await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
    expect(screen.queryByTestId('vault-setup')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-prereq-backup-fix'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it('opens the form once every prerequisite passes', async () => {
    await render(<VaultView {...props(none)} />);
    await openSetup();
    expect(screen.getByTestId('vault-setup')).toBeOnTheScreen();
  });

  it('offers only pairing before a guardian phone is paired, with Create off', async () => {
    const onCreate = jest.fn();
    await render(<VaultView {...props(none, { onCreate })} />);
    await openSetup();
    expect(screen.getByTestId('vault-pair')).toBeOnTheScreen();
    expect(screen.queryByTestId('vault-guardian-address')).toBeNull();
    expect(screen.queryByTestId('vault-gas-line')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-create'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('keeps Create off when the pairing names this account as its own guardian', async () => {
    const onCreate = jest.fn();
    const paired = {
      guardian: own,
      label: 'Pixel 8',
      salt: `0x${'ab'.repeat(32)}` as const,
      hours: 48 as const,
    };
    await render(<VaultView {...props(none, { onCreate, paired })} />);
    await fireEvent.press(screen.getByTestId('vault-create'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('opens the pairing screen with the chosen delay', async () => {
    const onPair = jest.fn();
    await render(<VaultView {...props(none, { onPair })} />);
    await openSetup();
    await fireEvent.press(screen.getByText(copy.vault.delayOption(24)));
    await fireEvent.press(screen.getByTestId('vault-pair'));
    expect(onPair).toHaveBeenCalledWith(24);
  });

  it('shows the gas line and the warning, then creates with the paired guardian and its salt', async () => {
    const onCreate = jest.fn();
    const salt = `0x${'ab'.repeat(32)}` as const;
    const paired = { guardian, label: 'Pixel 8', salt, hours: 24 as const };
    await render(<VaultView {...props(none, { onCreate, paired })} />);
    expect(screen.getByTestId('vault-paired-guardian')).toBeTruthy();
    expect(screen.getByText(copy.vault.gasLine('0.0005 ETH'))).toBeTruthy();
    expect(screen.getByText(copy.vault.keepApart)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('vault-create'));
    expect(onCreate).toHaveBeenCalledWith({
      guardian,
      guardianLabel: 'Pixel 8',
      cooldownHours: 24,
      salt,
    });
  });

  it('does not send a second create while one is in progress', async () => {
    const onCreate = jest.fn();
    const paired = {
      guardian,
      label: 'Pixel 8',
      salt: `0x${'ab'.repeat(32)}` as const,
      hours: 48 as const,
    };
    await render(<VaultView {...props({ ...none, busy: true }, { onCreate, paired })} />);
    await fireEvent.press(screen.getByTestId('vault-create'));
    expect(onCreate).not.toHaveBeenCalled();
  });
});

async function openSetup() {
  await fireEvent.press(screen.getByTestId('vault-set-up'));
  await fireEvent.press(screen.getByTestId('vault-prereq-phone-confirm'));
  await fireEvent.press(screen.getByTestId('vault-prereq-continue'));
}

describe('vault view while creating', () => {
  it('shows progress while signing and while the network is checked', async () => {
    const { rerender } = await render(
      <VaultView {...props({ ...none, stage: { kind: 'creating' } })} />,
    );
    expect(screen.getByText(copy.vault.creating)).toBeTruthy();
    await rerender(
      <VaultView {...props({ ...none, stage: { kind: 'confirming', hash: '0x01' } })} />,
    );
    expect(screen.getByText(copy.vault.confirming)).toBeTruthy();
    expect(screen.queryByTestId('vault-dashboard')).toBeNull();
  });

  it('never shows a mismatched vault as usable and names the first difference', async () => {
    const onReset = jest.fn();
    await render(
      <VaultView
        {...props({ ...none, stage: { kind: 'mismatch', field: 'owners' } }, { onReset })}
      />,
    );
    expect(screen.getByText(copy.vault.mismatchTitle)).toBeTruthy();
    expect(screen.getByText(/First difference: owners/)).toBeTruthy();
    expect(screen.queryByTestId('vault-dashboard')).toBeNull();
    await fireEvent.press(screen.getByText(copy.vault.startAgain));
    expect(onReset).toHaveBeenCalled();
  });
});

describe('vault view when setup did not finish', () => {
  it('says so, never shows a vault and offers to check again or start again', async () => {
    const onRecheck = jest.fn();
    const onReset = jest.fn();
    await render(
      <VaultView {...props({ ...none, stage: { kind: 'unfinished' } }, { onRecheck, onReset })} />,
    );
    expect(screen.getByText(copy.vault.unfinishedTitle)).toBeTruthy();
    expect(screen.getByText(copy.vault.unfinishedBody)).toBeTruthy();
    expect(screen.queryByTestId('vault-dashboard')).toBeNull();
    expect(screen.queryByText(copy.vault.protectedLabel(48))).toBeNull();
    await fireEvent.press(screen.getByText(copy.vault.checkAgain));
    expect(onRecheck).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(copy.vault.startAgain));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

describe('vault dashboard', () => {
  it('shows the protected state, the deposit address and the network warning', async () => {
    await render(<VaultView {...props(ready())} />);
    expect(screen.getByText(copy.vault.protectedLabel(48))).toBeTruthy();
    expect(screen.getByText(copy.vault.depositNote('Base Sepolia'))).toBeTruthy();
  });

  it('warns when the server is not watching the vault, and says how old a live watch is', async () => {
    const view = await render(
      <VaultView {...props(ready(), { watchStatus: { kind: 'inactive' } })} />,
    );
    expect(screen.getByText("Alerts for this vault aren't active")).toBeTruthy();
    await view.rerender(
      <VaultView {...props(ready(), { watchStatus: { kind: 'active', ageDays: 3 } })} />,
    );
    expect(screen.queryByText("Alerts for this vault aren't active")).toBeNull();
    expect(screen.getByText('Alerts for this vault are on · renewed 3 days ago')).toBeTruthy();
  });

  const gone = (overrides: Partial<ClosedItem> = {}): ClosedItem => ({
    nonce: 4n,
    fields: {
      to: '0x4444444444444444444444444444444444444444',
      value: 10n ** 18n,
      data: '0x',
      operation: 0,
    },
    txHash: `0x${'4'.repeat(64)}`,
    queuedAt: 1_000n,
    status: 'cancelled',
    foreign: false,
    ...overrides,
  });

  it('keeps a cancelled withdrawal on screen, marked Cancelled, with nothing to press', async () => {
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [gone()],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state)} />);
    const row = screen.getByTestId('vault-closed-4');
    expect(within(row).getByText(copy.vault.closedStatus.cancelled)).toBeTruthy();
    expect(screen.queryByTestId('vault-cancel-4')).toBeNull();
    expect(screen.queryByTestId('vault-execute-4')).toBeNull();
  });

  it('says plainly when older withdrawals could not be proven', async () => {
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: false,
      },
    });
    await render(<VaultView {...props(state)} />);
    expect(screen.getByText(copy.vault.historyIncompleteTitle)).toBeTruthy();
  });

  it('shows an empty queue as nothing waiting', async () => {
    await render(<VaultView {...props(ready())} />);
    expect(screen.getByText(copy.vault.queueEmptyTitle)).toBeTruthy();
  });

  it('counts down a cooling item from the chain clock and keeps Release away', async () => {
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [item()],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state)} />);
    expect(screen.getByText('1.5 ETH')).toBeTruthy();
    expect(screen.getByText(copy.vault.countdown('1 d 23 h'))).toBeTruthy();
    expect(screen.queryByTestId('vault-execute-5')).toBeNull();
    expect(screen.getByText(copy.vault.fromHere)).toBeTruthy();
  });

  it('releases only the ready head item', async () => {
    const onExecute = jest.fn();
    const ready0 = item({ status: 'ready', executable: true });
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [ready0, item({ nonce: 6n, status: 'ready', executable: false })],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state, { onExecute })} />);
    expect(screen.queryByTestId('vault-execute-6')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-execute-5'));
    expect(onExecute).toHaveBeenCalledWith(ready0.fields);
  });

  it('marks an item not queued from this phone in red and says what to do', async () => {
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [item({ foreign: true })],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state)} />);
    expect(screen.getByText(copy.vault.foreignTitle)).toBeTruthy();
    expect(screen.getByText(copy.vault.foreignBody)).toBeTruthy();
  });

  it('sends Cancel to the guardian phone instead of signing anything', async () => {
    const onExecute = jest.fn();
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [item()],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state, { onExecute })} />);
    await fireEvent.press(screen.getByTestId('vault-cancel-5'));
    expect(screen.getByText(copy.vault.cancelSheetBody)).toBeTruthy();
    expect(onExecute).not.toHaveBeenCalled();
  });

  it('offers Cancel all only when more than three are waiting', async () => {
    const many = (count: number) =>
      ready({
        queue: {
          kind: 'ok',
          state: delayState,
          items: Array.from({ length: count }, (_, index) => item({ nonce: BigInt(5 + index) })),
          source: 'chain',
          serverIgnored: false,
          truncated: false,
          closed: [gone()],
          historyComplete: true,
        },
      });
    const { rerender } = await render(<VaultView {...props(many(3))} />);
    expect(screen.queryByTestId('vault-cancel-all')).toBeNull();
    await rerender(<VaultView {...props(many(4))} />);
    expect(screen.getByText(copy.vault.cancelAll(4))).toBeTruthy();
    // A long history must not push the action off screen, so it comes after it.
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('"vault-cancel-all"')).toBeLessThan(tree.indexOf('"vault-closed-4"'));
  });

  it('offers to clear an expired item and gives it no Cancel', async () => {
    const onClearExpired = jest.fn();
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [item({ status: 'expired' })],
        source: 'chain',
        serverIgnored: false,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state, { onClearExpired })} />);
    expect(screen.queryByTestId('vault-cancel-5')).toBeNull();
    await fireEvent.press(screen.getByTestId('vault-clear-expired'));
    expect(onClearExpired).toHaveBeenCalled();
  });

  it('tells the user when the server list was ignored', async () => {
    const state = ready({
      queue: {
        kind: 'ok',
        state: delayState,
        items: [],
        source: 'chain',
        serverIgnored: true,
        truncated: false,
        closed: [],
        historyComplete: true,
      },
    });
    await render(<VaultView {...props(state)} />);
    expect(screen.getByText(copy.vault.serverIgnoredTitle)).toBeTruthy();
  });

  it('offers a retry when the queue cannot be read or proven', async () => {
    const onRefresh = jest.fn();
    const { rerender } = await render(
      <VaultView {...props(ready({ queue: { kind: 'unavailable' } }), { onRefresh })} />,
    );
    await fireEvent.press(screen.getByText(copy.vault.retry));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await rerender(
      <VaultView
        {...props(ready({ queue: { kind: 'items-failed', state: delayState } }), { onRefresh })}
      />,
    );
    expect(screen.getByText(copy.vault.queueFailedBody)).toBeTruthy();
  });

  it('shows placeholders while the first read is running', async () => {
    await render(<VaultView {...props(ready({ queue: null, loading: true }))} />);
    expect(screen.getByLabelText(copy.vault.queueLoading)).toBeTruthy();
  });

  it('warns when the guardian is low on gas and tops it up on request', async () => {
    const onTopUp = jest.fn();
    await render(<VaultView {...props(ready({ guardianBalance: 2n }), { onTopUp })} />);
    expect(screen.getByText(copy.vault.guardianLowTitle)).toBeTruthy();
    await fireEvent.press(screen.getByText(copy.vault.topUp));
    expect(onTopUp).toHaveBeenCalledWith(500_000_000_000_000n);
  });

  it('stays quiet about gas when the core could not price the floor', async () => {
    await render(<VaultView {...props(ready({ guardianBalance: 2n, guardianGasFloor: null }))} />);
    expect(screen.queryByText(copy.vault.guardianLowTitle)).toBeNull();
  });

  it('stays quiet about gas when the guardian balance is unknown', async () => {
    await render(<VaultView {...props(ready({ guardianBalance: null }))} />);
    expect(screen.queryByText(copy.vault.guardianLowTitle)).toBeNull();
  });

  it('keeps the test reminder until the vault is marked tested', async () => {
    const onMarkTested = jest.fn();
    await render(
      <VaultView {...props(ready({ record: { ...record, tested: false } }), { onMarkTested })} />,
    );
    await fireEvent.press(screen.getByText(copy.vault.testDone));
    expect(onMarkTested).toHaveBeenCalled();
  });

  it('queues a withdrawal only for a valid address and a positive amount', async () => {
    const onQueue = jest.fn();
    await render(<VaultView {...props(ready(), { onQueue })} />);
    await fireEvent.press(screen.getByTestId('vault-withdraw'));
    await fireEvent.press(screen.getByTestId('vault-withdraw-confirm'));
    expect(onQueue).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('vault-withdraw-to'), guardian);
    await fireEvent.changeText(screen.getByTestId('vault-withdraw-amount'), '0');
    await fireEvent.press(screen.getByTestId('vault-withdraw-confirm'));
    expect(onQueue).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('vault-withdraw-amount'), '0.25');
    await fireEvent.press(screen.getByTestId('vault-withdraw-confirm'));
    expect(onQueue).toHaveBeenCalledWith({
      to: guardian,
      value: 250_000_000_000_000_000n,
      data: '0x',
      operation: 0,
    });
  });

  it('shows the withdrawal under way on the button that started it', async () => {
    const { rerender } = await render(<VaultView {...props(ready())} />);
    await fireEvent.press(screen.getByTestId('vault-withdraw'));
    await fireEvent.changeText(screen.getByTestId('vault-withdraw-to'), guardian);
    await fireEvent.changeText(screen.getByTestId('vault-withdraw-amount'), '0.25');
    await fireEvent.press(screen.getByTestId('vault-withdraw-confirm'));
    await rerender(<VaultView {...props(ready({ busy: true }))} />);
    expect(screen.getByTestId('vault-withdraw')).toBeBusy();
    expect(screen.getByTestId('vault-release')).toBeDisabled();
    expect(screen.getByTestId('vault-release')).not.toBeBusy();
  });

  it('keeps a failure on screen as a banner with a way to dismiss it', async () => {
    const onDismissNotice = jest.fn();
    await render(
      <VaultView {...props(ready({ notice: { kind: 'offline' } }), { onDismissNotice })} />,
    );
    expect(
      within(screen.getByTestId('vault-notice')).getByText(copy.vault.notice.offline),
    ).toBeTruthy();
    expect(screen.queryByTestId('toast')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissNotice).toHaveBeenCalled();
  });

  it('toasts a finished action', async () => {
    await render(
      <VaultView
        {...props(ready({ notice: { kind: 'sent', what: 'queue', hash: `0x${'1'.repeat(64)}` } }))}
      />,
    );
    expect(screen.getByTestId('toast')).toBeTruthy();
    expect(screen.queryByTestId('vault-notice')).toBeNull();
  });
});

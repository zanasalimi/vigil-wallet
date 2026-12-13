import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { Address } from 'viem';

import { copy } from '../copy/copy';
import type { ClosedItem, QueueItem, QueueLoad } from '../vaults/queue';
import type { VaultRecord } from '../vaults/types';
import type { GuardianState } from './controller';
import { GuardianView, type GuardianViewProps } from './GuardianView';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe: '0x1111111111111111111111111111111111111111',
    delay: '0x2222222222222222222222222222222222222222',
    canceller: '0x3333333333333333333333333333333333333333',
    owner: main,
    guardian: own,
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'iPhone 15',
  createdBlock: 1n,
  createdAtMs: 1,
  watchedAtMs: 1,
  queuedHere: [],
  tested: false,
};

function item(nonce: bigint, overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    nonce,
    fields: {
      to: '0x4444444444444444444444444444444444444444',
      value: 1_500_000_000_000_000_000n,
      data: '0x',
      operation: 0,
    },
    txHash: '0x01',
    queuedAt: 1_000n,
    unlocksAt: 1_000n + 86_400n,
    expiresAt: null,
    status: 'cooling',
    executable: false,
    foreign: false,
    ...overrides,
  };
}

function queue(items: readonly QueueItem[], closed: readonly ClosedItem[] = []): QueueLoad {
  return {
    kind: 'ok',
    state: {
      txNonce: 5n,
      queueNonce: 5n + BigInt(items.length),
      cooldown: 86_400n,
      expiration: 604_800n,
      headTimestamp: 4_600n,
    },
    items,
    source: 'chain',
    serverIgnored: false,
    truncated: false,
    closed,
    historyComplete: true,
  };
}

const delayState = {
  txNonce: 5n,
  queueNonce: 5n,
  cooldown: 86_400n,
  expiration: 604_800n,
  headTimestamp: 4_600n,
};

function watching(overrides: Partial<GuardianState> = {}): GuardianState {
  return {
    stage: { kind: 'watching' },
    peerLabel: 'iPhone 15',
    pairedAtSecs: 1,
    record,
    queue: queue([]),
    loading: false,
    busy: false,
    offline: false,
    gas: { kind: 'ok' },
    notice: null,
    ...overrides,
  };
}

function props(
  state: GuardianState,
  overrides: Partial<GuardianViewProps> = {},
): GuardianViewProps {
  return {
    state,
    symbol: 'ETH',
    decimals: 18,
    onPair: jest.fn(),
    onRelease: jest.fn(),
    onRefresh: jest.fn(),
    onStop: jest.fn(),
    onDismissNotice: jest.fn(),
    onForget: jest.fn(),
    onRestore: jest.fn(),
    onLock: jest.fn(),
    ...overrides,
  };
}

describe('guardian view vault code', () => {
  it('shows the vault descriptor as a QR beside the queue, with what it is for', async () => {
    await render(<GuardianView {...props(watching())} />);
    expect(screen.getByText(copy.guardianMode.codeTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.guardianMode.codeBody)).toBeOnTheScreen();
    expect(screen.getByLabelText(copy.guardianMode.codeLabel)).toBeOnTheScreen();
  });

  it('shows no code before the vault is known', async () => {
    await render(<GuardianView {...props(watching({ record: null }))} />);
    expect(screen.queryByText(copy.guardianMode.codeTitle)).toBeNull();
  });
});

describe('guardian view history', () => {
  it('shows a withdrawal this phone stopped as Cancelled', async () => {
    const stopped = queue(
      [],
      [
        {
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
        },
      ],
    );
    await render(<GuardianView {...props(watching({ queue: stopped }))} />);
    expect(screen.getByText(copy.vault.closedStatus.cancelled)).toBeOnTheScreen();
    expect(screen.getByTestId('guardian-empty')).toBeOnTheScreen();
    // A long history must not push the actions off screen, so it comes after them.
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('"guardian-release"')).toBeGreaterThan(-1);
    expect(tree.indexOf('"guardian-release"')).toBeLessThan(tree.indexOf('"vault-closed-4"'));
  });
});

describe('guardian view headline', () => {
  it('names the main phone it is paired with', async () => {
    await render(<GuardianView {...props(watching({ peerLabel: 'iPhone 15' }))} />);
    expect(screen.getByText(copy.guardianMode.pairedHeadline('iPhone 15'))).toBeOnTheScreen();
  });

  it('does not leave a gap where a restored phone has no name for the main phone', async () => {
    await render(<GuardianView {...props(watching({ peerLabel: '' }))} />);
    expect(screen.getByText('Watching the vault')).toBeOnTheScreen();
  });
});

describe('guardian view forgetting the vault', () => {
  it('offers to forget a vault it is watching, and leaves the confirmation to the signer', async () => {
    const onForget = jest.fn();
    await render(<GuardianView {...props(watching(), { onForget })} />);
    await fireEvent.press(screen.getByText(copy.guardianMode.forgetAction));
    expect(onForget).toHaveBeenCalledTimes(1);
  });

  it('does not offer it while nothing is paired', async () => {
    await render(<GuardianView {...props(watching({ stage: { kind: 'not-paired' } }))} />);
    expect(screen.queryByText(copy.guardianMode.forgetAction)).toBeNull();
  });
});

describe('guardian view restoring the vault', () => {
  it('offers to scan the vault code when nothing is paired', async () => {
    const onRestore = jest.fn();
    await render(
      <GuardianView {...props(watching({ stage: { kind: 'not-paired' } }), { onRestore })} />,
    );
    await fireEvent.press(screen.getByText(copy.guardianMode.restoreAction));
    expect(onRestore).toHaveBeenCalledTimes(1);
  });

  it('keeps pairing as the first choice', async () => {
    await render(<GuardianView {...props(watching({ stage: { kind: 'not-paired' } }))} />);
    expect(screen.getByText(copy.guardianMode.pair)).toBeOnTheScreen();
  });
});

describe('guardian view withdrawal review', () => {
  it('opens the request screen from the queue', async () => {
    const onRelease = jest.fn();
    await render(<GuardianView {...props(watching(), { onRelease })} />);
    await fireEvent.press(screen.getByTestId('guardian-release'));
    expect(onRelease).toHaveBeenCalledTimes(1);
  });
});

describe('guardian view after this phone was replaced', () => {
  it('says this phone no longer guards the vault and offers to remove it', async () => {
    const onForget = jest.fn();
    await render(
      <GuardianView
        {...props(watching({ stage: { kind: 'replaced' }, record: null, queue: null }), {
          onForget,
        })}
      />,
    );
    expect(screen.getByText(copy.guardianMode.replacedTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.guardianMode.replacedBody)).toBeOnTheScreen();
    expect(screen.queryByTestId('guardian-release')).toBeNull();
    await fireEvent.press(screen.getByText(copy.guardianMode.replacedAction));
    expect(onForget).toHaveBeenCalledTimes(1);
  });
});

describe('guardian view', () => {
  it('offers pairing when nothing is paired', async () => {
    const onPair = jest.fn();
    await render(
      <GuardianView {...props(watching({ stage: { kind: 'not-paired' } }), { onPair })} />,
    );
    await fireEvent.press(screen.getByText(copy.guardianMode.pair));
    expect(onPair).toHaveBeenCalled();
  });

  it('shows a skeleton while the first read runs', async () => {
    await render(<GuardianView {...props(watching({ queue: null, loading: true }))} />);
    expect(screen.getByTestId('guardian-loading')).toBeTruthy();
  });

  it('says the vault is not on the network yet, and retries', async () => {
    const onRefresh = jest.fn();
    await render(
      <GuardianView {...props(watching({ stage: { kind: 'waiting' } }), { onRefresh })} />,
    );
    expect(screen.getByText(copy.guardianMode.waitingTitle)).toBeTruthy();
    await fireEvent.press(screen.getByText(copy.common.retry));
    expect(onRefresh).toHaveBeenCalled();
  });

  it('says so in words when offline while waiting', async () => {
    await render(
      <GuardianView {...props(watching({ stage: { kind: 'waiting' }, offline: true }))} />,
    );
    expect(screen.getByText(copy.guardianMode.waitingOffline)).toBeTruthy();
  });

  it('refuses to watch a vault that is not set up as agreed', async () => {
    await render(
      <GuardianView {...props(watching({ stage: { kind: 'mismatch', field: 'owners' } }))} />,
    );
    expect(screen.getByText(copy.guardianMode.mismatchTitle)).toBeTruthy();
    expect(screen.queryByTestId('guardian-stop-all')).toBeNull();
  });

  it('warns when the server is not watching the vault, and says how old a live watch is', async () => {
    const view = await render(
      <GuardianView {...props(watching(), { watchStatus: { kind: 'inactive' } })} />,
    );
    expect(screen.getByText("Alerts for this vault aren't active")).toBeTruthy();
    await view.rerender(
      <GuardianView {...props(watching(), { watchStatus: { kind: 'active', ageDays: 0 } })} />,
    );
    expect(screen.queryByText("Alerts for this vault aren't active")).toBeNull();
    expect(screen.getByText('Alerts for this vault are on · renewed today')).toBeTruthy();
  });

  it('shows the empty state when nothing is queued', async () => {
    await render(<GuardianView {...props(watching())} />);
    expect(screen.getByText(copy.guardianMode.emptyTitle)).toBeTruthy();
  });

  it('shows the queue error when the server list did not match the chain', async () => {
    await render(
      <GuardianView
        {...props(
          watching({
            queue: { kind: 'items-failed', state: delayState },
          }),
        )}
      />,
    );
    expect(screen.getByText(copy.guardianMode.queueFailedTitle)).toBeTruthy();
  });

  it('shows the offline state when the queue cannot be read', async () => {
    await render(<GuardianView {...props(watching({ queue: { kind: 'unavailable' } }))} />);
    expect(screen.getByText(copy.guardianMode.offlineTitle)).toBeTruthy();
  });

  it('lists each withdrawal with its amount and time left', async () => {
    await render(<GuardianView {...props(watching({ queue: queue([item(5n)]) }))} />);
    expect(screen.getByText(copy.guardianMode.requestTitle)).toBeTruthy();
    expect(screen.getByText(/1\.5 ETH to 0x4444…4444 · 23 h left/)).toBeTruthy();
  });

  it('opens the detail and stops that one withdrawal', async () => {
    const onStop = jest.fn();
    await render(
      <GuardianView {...props(watching({ queue: queue([item(5n), item(6n)]) }), { onStop })} />,
    );
    await fireEvent.press(screen.getByTestId('guardian-item-6'));
    expect(screen.getByText(copy.guardianMode.earlier(1))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guardian-stop-one'));
    expect(onStop).toHaveBeenCalledWith({ kind: 'item', nonce: 6n });
  });

  it('keeps the stop on screen as under way until the chain answers', async () => {
    const items = queue([item(5n), item(6n)]);
    const { rerender } = await render(<GuardianView {...props(watching({ queue: items }))} />);
    await fireEvent.press(screen.getByTestId('guardian-item-6'));
    await fireEvent.press(screen.getByTestId('guardian-stop-one'));
    await rerender(<GuardianView {...props(watching({ busy: true, queue: items }))} />);
    expect(screen.getByTestId('guardian-stop-one')).toBeBusy();
    await rerender(<GuardianView {...props(watching({ queue: items }))} />);
    await waitFor(() => {
      expect(screen.queryByTestId('guardian-stop-one')).toBeNull();
    });
  });

  it('shows stop-all under way while it runs', async () => {
    const items = queue([item(5n), item(6n)]);
    const { rerender } = await render(<GuardianView {...props(watching({ queue: items }))} />);
    await fireEvent.press(screen.getByTestId('guardian-stop-all'));
    await rerender(<GuardianView {...props(watching({ busy: true, queue: items }))} />);
    expect(screen.getByTestId('guardian-stop-all')).toBeBusy();
  });

  it('offers no stop for an expired withdrawal', async () => {
    await render(
      <GuardianView {...props(watching({ queue: queue([item(5n, { status: 'expired' })]) }))} />,
    );
    await fireEvent.press(screen.getByTestId('guardian-item-5'));
    expect(screen.queryByTestId('guardian-stop-one')).toBeNull();
  });

  it('marks a withdrawal that did not come from the main phone', async () => {
    await render(
      <GuardianView {...props(watching({ queue: queue([item(5n, { foreign: true })]) }))} />,
    );
    await fireEvent.press(screen.getByTestId('guardian-item-5'));
    expect(screen.getByText(copy.guardianMode.detailQueuedUnknown)).toBeTruthy();
  });

  it('stops everything from one button once two or more wait', async () => {
    const onStop = jest.fn();
    await render(
      <GuardianView {...props(watching({ queue: queue([item(5n), item(6n)]) }), { onStop })} />,
    );
    await fireEvent.press(screen.getByTestId('guardian-stop-all'));
    expect(onStop).toHaveBeenCalledWith({ kind: 'all' });
  });

  it('has no stop-all for a single withdrawal', async () => {
    await render(<GuardianView {...props(watching({ queue: queue([item(5n)]) }))} />);
    expect(screen.queryByTestId('guardian-stop-all')).toBeNull();
  });

  it('disables stopping while one is in flight', async () => {
    const onStop = jest.fn();
    await render(
      <GuardianView
        {...props(watching({ busy: true, queue: queue([item(5n), item(6n)]) }), { onStop })}
      />,
    );
    await fireEvent.press(screen.getByTestId('guardian-stop-all'));
    expect(onStop).not.toHaveBeenCalled();
  });

  it('warns when gas is low and when there is none', async () => {
    const { rerender } = await render(
      <GuardianView {...props(watching({ gas: { kind: 'low', stops: 2 } }))} />,
    );
    expect(screen.getByTestId('guardian-low-gas')).toBeTruthy();
    await rerender(<GuardianView {...props(watching({ gas: { kind: 'none' } }))} />);
    expect(screen.getByTestId('guardian-no-gas')).toBeTruthy();
  });

  it('keeps a stop that failed on screen until it is dismissed', async () => {
    await render(<GuardianView {...props(watching({ notice: { kind: 'failed' } }))} />);
    expect(
      within(screen.getByTestId('guardian-notice')).getByText(copy.guardianMode.failed),
    ).toBeTruthy();
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('reports the result of a stop and locks on request', async () => {
    const onLock = jest.fn();
    await render(
      <GuardianView
        {...props(watching({ notice: { kind: 'stopped-all', count: 2 } }), { onLock })}
      />,
    );
    expect(screen.getByText(copy.guardianMode.stoppedAll(2))).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guardian-lock'));
    expect(onLock).toHaveBeenCalled();
  });
});

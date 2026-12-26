import { walletIdOf } from '../../../test/fakes/wallets';
import type { ProposalAssessment, ProposalInput } from '../proposal';
import { createDappBus } from './dappBus';

const assessment: ProposalAssessment = {
  outcome: 'safe',
  host: 'app.example.org',
  registrable: 'example.org',
  verifiedHost: 'app.example.org',
  claimedHost: 'app.example.org',
  findings: [],
  approvedChains: [11155111],
  methods: [],
  events: [],
  signingAccounts: ['0x52908400098527886E0F7030069857D2E4169EE7'],
};
const proposal: ProposalInput = {
  proposer: { name: 'Example', url: 'https://app.example.org' },
  verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
  requiredNamespaces: {},
  optionalNamespaces: {},
};

describe('dapp prompt bus', () => {
  it('shows one card at a time and answers each exactly once', async () => {
    const bus = createDappBus();
    const first = bus.ui.reviewProposal(assessment, proposal);
    const second = bus.ui.confirmWatchAsset({
      kind: 'listed',
      domain: 'app.example.org',
      chainId: 1,
      symbol: 'USDC',
      address: '0x1',
      decimals: 6,
    });
    expect(bus.current()?.kind).toBe('proposal');
    const shown = bus.current();
    if (shown?.kind !== 'proposal') throw new Error('expected a proposal');
    shown.answer({ decision: 'cancel' });
    shown.answer({ decision: 'approve', walletId: walletIdOf(1) });
    expect(await first).toEqual({ decision: 'cancel' });
    expect(bus.current()?.kind).toBe('watch');
    const watch = bus.current();
    if (watch?.kind !== 'watch') throw new Error('expected a watch card');
    watch.answer('add');
    expect(await second).toBe('add');
    expect(bus.current()).toBeNull();
  });

  it('resolves a refusal when it is dismissed', async () => {
    const bus = createDappBus();
    const done = bus.ui.showRefusal({
      code: 'method_unsupported',
      method: 'eth_x',
      domain: 'app.example.org',
    });
    const card = bus.current();
    if (card?.kind !== 'refusal') throw new Error('expected a refusal');
    card.answer();
    await expect(done).resolves.toBeUndefined();
  });

  it('keeps a done island apart from the toast, and a lock withdraws it', () => {
    const bus = createDappBus();
    bus.ui.approved?.({ domain: 'app.uniswap.org', amount: 'up to 100 USDC' });
    expect(bus.island()).toEqual({
      caption: 'Approved',
      message: 'app.uniswap.org · up to 100 USDC',
      trailing: 'Done',
      domain: 'app.uniswap.org',
    });
    expect(bus.toast()).toBeNull();
    bus.cancelAll();
    expect(bus.island()).toBeNull();
    bus.ui.approved?.({ domain: 'app.uniswap.org', amount: null });
    expect(bus.island()).toBeNull();
  });

  it('names only the site when the amount is not known', () => {
    const bus = createDappBus();
    bus.ui.approved?.({ domain: 'app.uniswap.org', amount: null });
    expect(bus.island()?.message).toBe('app.uniswap.org');
  });

  it('keeps the latest toast until it is cleared', () => {
    const bus = createDappBus();
    const seen: (string | null)[] = [];
    bus.subscribe(() => seen.push(bus.toast()));
    bus.ui.toast('session_connected', 'app.example.org');
    expect(bus.toast()).toBe('Connected to app.example.org');
    bus.clearToast();
    expect(bus.toast()).toBeNull();
    expect(seen).toEqual(['Connected to app.example.org', null]);
  });

  it('shows a plain message as a toast', () => {
    const bus = createDappBus();
    bus.notify('Try again');
    expect(bus.toast()).toBe('Try again');
  });

  it('cancels what is waiting when the wallet locks', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    const watch = bus.ui.confirmWatchAsset({
      kind: 'unlisted',
      domain: 'a.example',
      chainId: 1,
      symbol: 'X',
      address: '0x1',
      decimals: 1,
    });
    bus.cancelAll();
    expect(await review).toEqual({ decision: 'cancel' });
    expect(await watch).toBe('cancel');
    expect(bus.current()).toBeNull();
  });

  it('clears the toast on lock and drops toasts raised while locked', () => {
    const bus = createDappBus();
    bus.releaseNotices('real');
    bus.ui.toast('network_switched', 'app.example.org', 'Base Sepolia');
    expect(bus.toast()).not.toBeNull();
    bus.cancelAll();
    expect(bus.toast()).toBeNull();
    bus.ui.toast('network_switched', 'app.example.org', 'Base Sepolia');
    expect(bus.toast()).toBeNull();
    bus.releaseNotices('decoy');
    bus.ui.toast('network_switched', 'app.example.org', 'Base Sepolia');
    expect(bus.toast()).not.toBeNull();
  });

  describe('requests declined by a lock', () => {
    it('holds the notice back until the wallet is unlocked again', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org']);
      expect(bus.toast()).toBeNull();
      bus.releaseNotices('real');
      expect(bus.toast()).toBe(
        'A request from app.example.org was declined because the app locked.',
      );
    });

    it('names each site once and says how many when there are several', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['a.example.org', 'b.example.org']);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe(
        'Requests from a.example.org and b.example.org were declined because the app locked.',
      );
    });

    it('says how many requests one site had waiting', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org', 'app.example.org']);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe(
        '2 requests from app.example.org were declined because the app locked.',
      );
    });

    it('counts sites, not requests, when many sites were waiting', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['a.example.org', 'a.example.org', 'b.example.org', 'c.example.org']);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe('Requests from 3 sites were declined because the app locked.');
    });

    it('counts requests from sites it cannot name without naming anyone', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock([], 1);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe('A request was declined because the app locked.');
      bus.clearToast();
      bus.ui.declinedOnLock(['a.example.org'], 2);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe('3 requests were declined because the app locked.');
    });

    it('shows a notice once', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org']);
      bus.releaseNotices('real');
      bus.clearToast();
      bus.releaseNotices('real');
      expect(bus.toast()).toBeNull();
    });

    it('shows the notice only to the persona that was locked', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org']);
      bus.releaseNotices('duress');
      expect(bus.toast()).toBeNull();
      bus.releaseNotices('real');
      expect(bus.toast()).toBeNull();
    });

    it('shows the notice when the same persona unlocks again', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org']);
      bus.releaseNotices('real');
      expect(bus.toast()).toBe(
        'A request from app.example.org was declined because the app locked.',
      );
    });

    it('drops the notice when the persona cannot be identified', () => {
      const bus = createDappBus();
      bus.releaseNotices('real');
      bus.ui.declinedOnLock(['app.example.org']);
      bus.releaseNotices(null);
      bus.releaseNotices('real');
      expect(bus.toast()).toBeNull();
    });

    it('declines what is on screen when the wallet locks', async () => {
      const bus = createDappBus();
      const review = bus.ui.reviewProposal(assessment, proposal);
      bus.cancelAll();
      await expect(review).resolves.toEqual({ decision: 'cancel' });
    });
  });

  it('shows a card while an app is being checked and takes it away when asked', () => {
    const bus = createDappBus();
    const onCancel = jest.fn();
    const dismiss = bus.ui.checkingApp?.(onCancel);
    expect(bus.current()?.kind).toBe('checking');
    dismiss?.();
    expect(bus.current()).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('passes the user cancelling the check on and closes the card', () => {
    const bus = createDappBus();
    const onCancel = jest.fn();
    bus.ui.checkingApp?.(onCancel);
    const card = bus.current();
    if (card?.kind !== 'checking') throw new Error('expected a checking card');
    card.cancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(bus.current()).toBeNull();
  });

  it('drops a checking card when the wallet locks', () => {
    const bus = createDappBus();
    bus.ui.checkingApp?.(jest.fn());
    bus.cancelAll();
    expect(bus.current()).toBeNull();
  });
});

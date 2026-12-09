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
      symbol: 'USDC',
      address: '0x1',
      decimals: 6,
    });
    expect(bus.current()?.kind).toBe('proposal');
    const shown = bus.current();
    if (shown?.kind !== 'proposal') throw new Error('expected a proposal');
    shown.answer({ decision: 'cancel' });
    shown.answer({ decision: 'approve', account: assessment.signingAccounts[0] ?? '' });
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
      symbol: 'X',
      address: '0x1',
      decimals: 1,
    });
    bus.cancelAll();
    expect(await review).toEqual({ decision: 'cancel' });
    expect(await watch).toBe('cancel');
    expect(bus.current()).toBeNull();
  });
});

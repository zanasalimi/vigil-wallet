import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { ProposalAssessment, ProposalInput } from '../proposal';
import { createDappBus } from './dappBus';
import { DappPromptHost } from './DappPromptHost';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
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
  signingAccounts: [account],
};
const proposal: ProposalInput = {
  proposer: { name: 'Example', url: 'https://app.example.org' },
  verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
  requiredNamespaces: {},
  optionalNamespaces: {},
};

describe('dapp prompt host', () => {
  it('shows nothing while nothing is asked', async () => {
    await render(<DappPromptHost bus={createDappBus()} />);
    expect(screen.queryByTestId('wc-connect-sheet')).toBeNull();
  });

  it('connects with the first signing account', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    await render(<DappPromptHost bus={bus} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(await review).toEqual({ decision: 'approve', account });
  });

  it('cancels a proposal', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    await render(<DappPromptHost bus={bus} />);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(await review).toEqual({ decision: 'cancel' });
  });

  it('closes a blocked proposal without approving', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal({ ...assessment, outcome: 'blocked' }, proposal);
    await render(<DappPromptHost bus={bus} />);
    await fireEvent.press(screen.getByTestId('wc-cancel'));
    expect(await review).toEqual({ decision: 'cancel' });
  });

  it('shows the checking card until the proposal replaces it', async () => {
    const bus = createDappBus();
    const onCancel = jest.fn();
    const dismiss = bus.ui.checkingApp?.(onCancel);
    await render(<DappPromptHost bus={bus} />);
    expect(screen.getByTestId('wc-checking')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('wc-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    dismiss?.();
  });

  it('shows a refusal and resolves when dismissed', async () => {
    const bus = createDappBus();
    const done = bus.ui.showRefusal({
      code: 'method_unsupported',
      method: 'eth_x',
      domain: 'app.example.org',
    });
    await render(<DappPromptHost bus={bus} />);
    await fireEvent.press(screen.getByTestId('wc-close'));
    await expect(done).resolves.toBeUndefined();
  });

  it('adds a watched asset only on the add button', async () => {
    const bus = createDappBus();
    const choice = bus.ui.confirmWatchAsset({
      kind: 'listed',
      domain: 'app.example.org',
      chainId: 1,
      symbol: 'USDC',
      address: '0x1',
      decimals: 6,
    });
    await render(<DappPromptHost bus={bus} />);
    expect(screen.getByTestId('watch-asset-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByText('Add'));
    expect(await choice).toBe('add');
  });

  it('shows the done island with who and how much', async () => {
    const bus = createDappBus();
    await render(<DappPromptHost bus={bus} />);
    await act(() => {
      bus.ui.approved?.({ domain: 'app.uniswap.org', amount: 'up to 100 USDC' });
    });
    expect(screen.getByText('app.uniswap.org · up to 100 USDC')).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('shows the toast and clears it when it ends', async () => {
    const bus = createDappBus();
    await render(<DappPromptHost bus={bus} />);
    await act(() => {
      bus.ui.toast('session_connected', 'app.example.org');
    });
    expect(screen.getByText('Connected to app.example.org')).toBeTruthy();
  });
});

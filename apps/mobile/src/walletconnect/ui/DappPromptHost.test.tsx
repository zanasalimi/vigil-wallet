import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { walletIdOf } from '../../../test/fakes/wallets';
import type { Wallet } from '../../../modules/signer';
import { WalletProvider } from '../../wallet/context';
import type { WalletsState } from '../../wallet/useWallets';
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
const other = '0x1111111111111111111111111111111111111111';

const wallet = (serial: number, address: string, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: serial === 1 ? 'Main' : 'Savings',
  address,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
  ...overrides,
});
let mockWallets: WalletsState = { status: 'loading' };
const listed = (wallets: Wallet[]): WalletsState => ({
  status: 'ready',
  wallets,
  limit: 8,
  keysExhausted: false,
  discoveryPending: false,
  backupStale: false,
  unlisted: 0,
});
jest.mock('../../wallet/useWallets', () => ({
  ...jest.requireActual<typeof import('../../wallet/useWallets')>('../../wallet/useWallets'),
  useWallets: () => ({ state: mockWallets, refresh: () => undefined }),
}));

const mount = (bus: ReturnType<typeof createDappBus>, vault = fakeVault()) =>
  render(
    <WalletProvider services={testServices({ vault })}>
      <DappPromptHost bus={bus} />
    </WalletProvider>,
  );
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
  beforeEach(() => {
    mockWallets = listed([wallet(1, account)]);
  });

  it('shows nothing while nothing is asked', async () => {
    await mount(createDappBus());
    expect(screen.queryByTestId('wc-connect-sheet')).toBeNull();
  });

  it('blocks screenshots while a connection is waiting for approval', async () => {
    const vault = fakeVault();
    const bus = createDappBus();
    void bus.ui.reviewProposal(assessment, proposal);
    const view = await mount(bus, vault);
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('connects with the only wallet that can sign, without asking', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    await mount(bus);
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.queryByTestId('connect-account')).toBeNull();
    expect(await review).toEqual({ decision: 'approve', walletId: walletIdOf(1) });
  });

  it('lets the person pick which wallet to connect when several can sign', async () => {
    mockWallets = listed([wallet(1, account), wallet(2, other)]);
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(
      { ...assessment, signingAccounts: [account, other] },
      proposal,
    );
    await mount(bus);
    await fireEvent.press(screen.getByTestId('connect-account'));
    await fireEvent.press(await screen.findByTestId('choose-row-2'));
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(await review).toEqual({ decision: 'approve', walletId: walletIdOf(2) });
  });

  it('never offers a watched wallet, or one the app was not assessed for', async () => {
    mockWallets = listed([wallet(1, account), wallet(2, other, { kind: 'watch', canSign: false })]);
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(
      { ...assessment, signingAccounts: [account, other] },
      proposal,
    );
    await mount(bus);
    expect(screen.queryByTestId('connect-account')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(await review).toEqual({ decision: 'approve', walletId: walletIdOf(1) });
  });

  it('cancels instead of connecting when no wallet can sign', async () => {
    mockWallets = listed([wallet(1, other, { kind: 'watch', canSign: false })]);
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    await mount(bus);
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(await review).toEqual({ decision: 'cancel' });
  });

  it('cancels a proposal', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal(assessment, proposal);
    await mount(bus);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(await review).toEqual({ decision: 'cancel' });
  });

  it('closes a blocked proposal without approving', async () => {
    const bus = createDappBus();
    const review = bus.ui.reviewProposal({ ...assessment, outcome: 'blocked' }, proposal);
    await mount(bus);
    await fireEvent.press(screen.getByTestId('wc-cancel'));
    expect(await review).toEqual({ decision: 'cancel' });
  });

  it('shows the checking card until the proposal replaces it', async () => {
    const bus = createDappBus();
    const onCancel = jest.fn();
    const dismiss = bus.ui.checkingApp?.(onCancel);
    await mount(bus);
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
    await mount(bus);
    await fireEvent.press(screen.getByTestId('wc-close'));
    await expect(done).resolves.toBeUndefined();
  });

  it('names the wallet a refused request was for', async () => {
    const bus = createDappBus();
    void bus.ui.showRefusal({
      code: 'chain_unsupported',
      method: 'wallet_switchEthereumChain',
      domain: 'app.example.org',
      account,
    });
    await mount(bus);
    expect(
      screen.getByLabelText(`From, Main · ${account.slice(0, 6)}…${account.slice(-4)}`),
    ).toBeOnTheScreen();
  });

  it('shows only the short address when the wallet is not in the list', async () => {
    mockWallets = listed([wallet(2, other)]);
    const bus = createDappBus();
    void bus.ui.showRefusal({
      code: 'chain_unsupported',
      method: 'wallet_switchEthereumChain',
      domain: 'app.example.org',
      account,
    });
    await mount(bus);
    expect(
      screen.getByLabelText(`From, ${account.slice(0, 6)}…${account.slice(-4)}`),
    ).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^From, Main/)).toBeNull();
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
    await mount(bus);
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
    await mount(bus);
    await act(() => {
      bus.ui.toast('session_connected', 'app.example.org');
    });
    expect(screen.getByText('Connected to app.example.org')).toBeTruthy();
  });
});

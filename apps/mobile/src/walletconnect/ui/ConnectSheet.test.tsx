import { fireEvent, render, screen } from '@testing-library/react-native';

import { PhishingList } from '../phishing';
import { assessProposal, type ProposalInput } from '../proposal';
import { ConnectSheet } from './ConnectSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const now = 1_800_000_000;
const account = '0x52908400098527886E0F7030069857D2E4169EE7';

function proposal(overrides: Partial<ProposalInput> = {}): ProposalInput {
  return {
    proposer: { name: 'Example Swap', url: 'https://app.example.org' },
    verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
    requiredNamespaces: {
      eip155: { chains: ['eip155:11155111'], methods: ['personal_sign'], events: [] },
    },
    optionalNamespaces: {},
    ...overrides,
  };
}

function lists(blocked: string[] = []): PhishingList {
  return PhishingList.empty().applied(
    [
      {
        blockAdd: blocked,
        blockRemove: [],
        allowAdd: [],
        allowRemove: [],
        next: '1',
        hasMore: false,
        sourceUpdatedAt: now,
      },
    ],
    false,
  );
}

function assess(input: ProposalInput, blocked: string[] = []) {
  return assessProposal(input, {
    now,
    phishing: lists(blocked),
    knownDomains: ['uniswap.org'],
    network: { mode: 'testnet', enabledChainIds: new Set([11155111]) },
    signingAccounts: [account],
  });
}

function setup(input: ProposalInput, blocked: string[] = []) {
  const handlers = {
    onConnect: jest.fn(),
    onConnectAnyway: jest.fn(),
    onCancel: jest.fn(),
    onClose: jest.fn(),
  };
  const view = (
    <ConnectSheet
      visible
      assessment={assess(input, blocked)}
      proposal={input}
      account={account}
      {...handlers}
    />
  );
  return { handlers, view };
}

describe('ConnectSheet safe', () => {
  it('offers Connect as the primary action and shows the evidence', async () => {
    const { view, handlers } = setup(proposal());
    await render(view);
    expect(screen.getByText('example.org')).toBeOnTheScreen();
    expect(screen.getByText('Domain confirmed by WalletConnect')).toBeOnTheScreen();
    expect(screen.getByText('From app.example.org · not written by Vigil')).toBeOnTheScreen();
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('See your address and balances')).toBeOnTheScreen();
    expect(screen.getByText('Never move funds without asking you')).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: No warnings')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(handlers.onConnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Connect anyway' })).toBeNull();
  });

  it('names the safe actions for the end-to-end flows', async () => {
    const { view } = setup(proposal());
    await render(view);
    expect(screen.getByTestId('wc-connect')).toBeOnTheScreen();
    expect(screen.getByTestId('wc-cancel')).toBeOnTheScreen();
    expect(screen.queryByTestId('wc-connect-anyway')).toBeNull();
  });

  it('cancels from the Cancel button', async () => {
    const { view, handlers } = setup(proposal());
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('ConnectSheet caution', () => {
  const unknown = proposal({ verify: { validation: 'UNKNOWN', origin: '', isScam: false } });

  it('makes Cancel the primary action and Connect anyway the quiet one', async () => {
    const { view, handlers } = setup(unknown);
    await render(view);
    expect(
      screen.getByText("Couldn't confirm the domain. The request may not come from this site."),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: Check first')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(screen.queryByTestId('wc-connect')).toBeNull();
    expect(screen.getByTestId('wc-connect-anyway')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect anyway' }));
    expect(handlers.onConnectAnyway).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  it('says the weight of each finding in a word, not by colour', async () => {
    const { view } = setup(unknown);
    await render(view);
    expect(screen.getByText('Caution')).toBeOnTheScreen();
    expect(screen.getByLabelText(/^Caution. /)).toHaveProp('accessible', true);
  });

  it('names the known domain a lookalike imitates', async () => {
    const lookalike = proposal({
      proposer: { name: 'Uniswap', url: 'https://uniswaap.org' },
      verify: { validation: 'VALID', origin: 'https://uniswaap.org', isScam: false },
    });
    const { view } = setup(lookalike);
    await render(view);
    expect(
      screen.getByText(
        "This looks like uniswap.org, but it's uniswaap.org. Check the address in your browser.",
      ),
    ).toBeOnTheScreen();
  });
});

describe('ConnectSheet blocked', () => {
  it('shows only Close for a phishing-list hit', async () => {
    const { view, handlers } = setup(proposal(), ['example.org']);
    await render(view);
    expect(screen.getByText('Known phishing site')).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: Blocked')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect anyway' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await fireEvent.press(screen.getByTestId('wc-close'));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('says to turn on mainnet when the app needs a mainnet', async () => {
    const mainnet = proposal({
      requiredNamespaces: { eip155: { chains: ['eip155:1'], methods: [], events: [] } },
    });
    const { view } = setup(mainnet);
    await render(view);
    expect(
      screen.getByText(
        'This app needs Ethereum, a mainnet. Turn on mainnet in Settings, then connect again.',
      ),
    ).toBeOnTheScreen();
  });

  it('draws a dapp name that tries to impersonate Vigil inside the untrusted block only', async () => {
    const impostor = proposal({
      proposer: { name: 'Vigil Support', url: 'https://app.example.org' },
    });
    const { view } = setup(impostor);
    await render(view);
    expect(
      screen.getByText('Calls itself “Vigil Support” · not verified', { exact: false }),
    ).toBeOnTheScreen();
    expect(
      screen.getByText("This app uses a name it isn't allowed to use. Vigil won't connect to it."),
    ).toBeOnTheScreen();
  });
});

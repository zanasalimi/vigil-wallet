import { act, fireEvent, render, screen } from '@testing-library/react-native';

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
  const handlers = { onConnect: jest.fn(), onCancel: jest.fn() };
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
    expect(screen.getByTestId('wc-name')).toHaveTextContent('example.org');
    expect(screen.getByTestId('wc-domain')).toHaveTextContent('app.example.org');
    expect(screen.getByTestId('dapp-logo', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Connect' })).toBeOnTheScreen();
    expect(
      screen.getByText(
        "It will see your address and balances and can ask you to sign. It can't move anything without your approval.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('See your address and balances')).toBeOnTheScreen();
    expect(screen.getByText('Ask you to approve transactions')).toBeOnTheScreen();
    expect(screen.getByText('Never move funds without asking')).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: Verified domain')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect' }));
    expect(handlers.onConnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('wc-connect-anyway')).toBeNull();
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

  it('asks for a hold to connect and keeps Cancel quiet', async () => {
    const { view, handlers } = setup(unknown);
    await render(view);
    expect(
      screen.getByText("Couldn't confirm the domain. The request may not come from this site."),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: Check first')).toBeOnTheScreen();
    expect(screen.queryByTestId('wc-connect')).toBeNull();
    expect(screen.getByTestId('wc-connect-anyway')).toBeOnTheScreen();
    expect(screen.getByText('Hold to connect')).toBeOnTheScreen();
    expect(handlers.onConnect).not.toHaveBeenCalled();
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

  it('puts the imitated name in a red chip and still asks for a hold', async () => {
    const lookalike = proposal({
      proposer: { name: 'Uniswap', url: 'https://uniswaap.org' },
      verify: { validation: 'VALID', origin: 'https://uniswaap.org', isScam: false },
    });
    await render(setup(lookalike).view);
    expect(screen.getByLabelText('Risk: Copies Uniswap · phishing')).toBeOnTheScreen();
    expect(screen.getByTestId('wc-connect-anyway')).toBeOnTheScreen();
  });
});

describe('ConnectSheet blocked', () => {
  it('says plainly when the app wants a network Vigil does not support', async () => {
    const zk = proposal({
      requiredNamespaces: {
        eip155: { chains: ['eip155:324'], methods: ['personal_sign'], events: [] },
      },
    });
    const { view, handlers } = setup(zk);
    await render(view);
    expect(screen.getByText("example.org wants a network Vigil doesn't support")).toBeOnTheScreen();
    expect(
      screen.getByText('It asked for zkSync Era. Nothing was connected and nothing was shared.'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('wc-connect')).toBeNull();
    await fireEvent.press(screen.getByText('OK'));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  it('says the app is flagged and offers only Cancel for a phishing-list hit', async () => {
    const { view, handlers } = setup(proposal(), ['example.org']);
    await render(view);
    expect(screen.getByText('Known phishing site')).toBeOnTheScreen();
    expect(screen.getByLabelText('Risk: Blocked')).toBeOnTheScreen();
    expect(screen.getByText('This app is flagged as unsafe.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(screen.queryByText('Hold to connect')).toBeNull();
    await fireEvent.press(screen.getByTestId('wc-cancel'));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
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

describe('ConnectSheet while the app is being checked', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function checking() {
    const handlers = { onConnect: jest.fn(), onCancel: jest.fn() };
    return {
      handlers,
      view: <ConnectSheet visible assessment={null} account="" {...handlers} />,
    };
  }

  it('shows a card-shaped skeleton and only a way out, never Connect', async () => {
    const { view } = checking();
    await render(view);
    expect(screen.getByTestId('wc-checking')).toBeOnTheScreen();
    expect(screen.queryByTestId('wc-connect')).toBeNull();
    expect(screen.queryByText('Hold to connect')).toBeNull();
  });

  it('says what it is doing after 2 seconds', async () => {
    const { view } = checking();
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getAllByText('Checking this app...').length).toBeGreaterThan(0);
  });

  it('offers Keep waiting and Cancel after 10 seconds, and Cancel rejects the proposal', async () => {
    const { view, handlers } = checking();
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });
    expect(screen.getByText('Keep waiting')).toBeOnTheScreen();
    await fireEvent.press(screen.getAllByText('Cancel')[0] as never);
    expect(handlers.onCancel).toHaveBeenCalled();
  });
});

describe('ConnectSheet offline', () => {
  function offlineView(input: ProposalInput) {
    const handlers = { onConnect: jest.fn(), onCancel: jest.fn() };
    return {
      handlers,
      view: (
        <ConnectSheet
          visible
          offline
          assessment={assess(input)}
          proposal={input}
          account={account}
          {...handlers}
        />
      ),
    };
  }

  it('turns Connect off and says why, while Cancel still works', async () => {
    const { view, handlers } = offlineView(proposal());
    await render(view);
    expect(screen.getByTestId('wc-connect')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('wc-connect'));
    expect(handlers.onConnect).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('wc-cancel'));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  it('says so in words next to a held connect too', async () => {
    const { view } = offlineView(
      proposal({ verify: { validation: 'UNKNOWN', origin: '', isScam: false } }),
    );
    await render(view);
    expect(screen.getByTestId('wc-offline')).toHaveTextContent(
      'Connect to the internet to connect this app.',
    );
  });
});

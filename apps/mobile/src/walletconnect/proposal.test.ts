import { PhishingList, type PhishingPage } from './phishing';
import {
  assessProposal,
  buildApproval,
  type ProposalInput,
  type ProposalContext,
} from './proposal';

const now = 1_800_000_000;
const account = '0x52908400098527886E0F7030069857D2E4169EE7';

function listFor(blocked: string[], updatedAt = now): PhishingList {
  const page: PhishingPage = {
    blockAdd: blocked,
    blockRemove: [],
    allowAdd: [],
    allowRemove: [],
    next: '1',
    hasMore: false,
    sourceUpdatedAt: updatedAt,
  };
  return PhishingList.empty().applied([page], false);
}

function context(overrides: Partial<ProposalContext> = {}): ProposalContext {
  return {
    now,
    phishing: listFor([]),
    knownDomains: ['uniswap.org'],
    network: { mode: 'testnet', enabledChainIds: new Set([11155111, 84532]) },
    signingAccounts: [account],
    ...overrides,
  };
}

function proposal(overrides: Partial<ProposalInput> = {}): ProposalInput {
  return {
    proposer: { name: 'Example Swap', url: 'https://app.example.org' },
    verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
    requiredNamespaces: {
      eip155: {
        chains: ['eip155:11155111'],
        methods: ['eth_sendTransaction', 'personal_sign'],
        events: ['chainChanged'],
      },
    },
    optionalNamespaces: {},
    ...overrides,
  };
}

function kinds(input: ProposalInput, ctx = context()): string[] {
  return assessProposal(input, ctx).findings.map((finding) => finding.kind);
}

describe('assessProposal', () => {
  it('is safe for a confirmed https domain with fresh lists', () => {
    const result = assessProposal(proposal(), context());
    expect(result.outcome).toBe('safe');
    expect(result.host).toBe('app.example.org');
    expect(result.approvedChains).toEqual([11155111]);
    expect(kinds(proposal())).toEqual(['verify_valid']);
  });

  it('blocks a phishing-list hit on the host or a parent domain', () => {
    const ctx = context({ phishing: listFor(['example.org']) });
    const result = assessProposal(proposal(), ctx);
    expect(result.outcome).toBe('blocked');
    expect(kinds(proposal(), ctx)).toContain('phishing');
  });

  it('blocks when Verify says the request did not come from the domain', () => {
    const input = proposal({
      verify: { validation: 'INVALID', origin: 'https://app.example.org', isScam: false },
    });
    expect(assessProposal(input, context()).outcome).toBe('blocked');
    expect(kinds(input)).toContain('verify_invalid');
  });

  it('blocks a domain Verify flags as a scam', () => {
    const input = proposal({
      verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: true },
    });
    expect(kinds(input)).toContain('verify_scam');
    expect(assessProposal(input, context()).outcome).toBe('blocked');
  });

  it('asks for caution when Verify cannot tell', () => {
    const input = proposal({
      verify: { validation: 'UNKNOWN', origin: '', isScam: false },
    });
    const result = assessProposal(input, context());
    expect(result.outcome).toBe('caution');
    expect(kinds(input)).toContain('verify_unknown');
    expect(result.host).toBe('app.example.org');
  });

  it('asks for caution when the lists are older than seven days or missing', () => {
    const stale = context({ phishing: listFor([], now - 8 * 86_400) });
    expect(assessProposal(proposal(), stale).outcome).toBe('caution');
    expect(kinds(proposal(), stale)).toContain('lists_stale');
    const missing = context({ phishing: PhishingList.empty() });
    expect(kinds(proposal(), missing)).toContain('lists_unavailable');
  });

  it('asks for caution for a lookalike of a known dapp and names it', () => {
    const input = proposal({
      proposer: { name: 'Uniswap', url: 'https://uniswaap.org' },
      verify: { validation: 'VALID', origin: 'https://uniswaap.org', isScam: false },
    });
    const finding = assessProposal(input, context()).findings.find((f) => f.kind === 'lookalike');
    expect(finding).toEqual({ kind: 'lookalike', severity: 'caution', known: 'uniswap.org' });
  });

  it('gives both the confirmed and the claimed host', () => {
    const input = proposal({
      proposer: { name: 'Example Swap', url: 'https://claimed.example.net' },
    });
    const result = assessProposal(input, context());
    expect(result.verifiedHost).toBe('app.example.org');
    expect(result.claimedHost).toBe('claimed.example.net');
  });

  it('checks the claimed host against the phishing list even when Verify confirms another', () => {
    const input = proposal({
      proposer: { name: 'Example Swap', url: 'https://claimed.example.net' },
    });
    expect(kinds(input, context({ phishing: listFor(['claimed.example.net']) }))).toContain(
      'phishing',
    );
  });

  it('warns when an unconfirmed site claims the address of a known dapp', () => {
    const input = proposal({
      proposer: { name: 'Uniswap', url: 'https://app.uniswap.org' },
      verify: { validation: 'UNKNOWN', origin: '', isScam: false },
    });
    const finding = assessProposal(input, context()).findings.find(
      (f) => f.kind === 'claims_known_dapp',
    );
    expect(finding).toEqual({
      kind: 'claims_known_dapp',
      severity: 'caution',
      known: 'uniswap.org',
    });
  });

  it('does not warn when Verify confirms the known dapp itself', () => {
    const input = proposal({
      proposer: { name: 'Uniswap', url: 'https://app.uniswap.org' },
      verify: { validation: 'VALID', origin: 'https://app.uniswap.org', isScam: false },
    });
    expect(kinds(input)).not.toContain('claims_known_dapp');
  });

  it('warns when Verify confirms a different site than the known dapp the proposal claims', () => {
    const input = proposal({
      proposer: { name: 'Uniswap', url: 'https://app.uniswap.org' },
      verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
    });
    expect(kinds(input)).toContain('claims_known_dapp');
  });

  it('asks for caution for http and for IDN hosts', () => {
    const http = proposal({
      proposer: { name: 'Example', url: 'http://app.example.org' },
      verify: { validation: 'VALID', origin: 'http://app.example.org', isScam: false },
    });
    expect(kinds(http)).toContain('insecure_origin');
    const idn = proposal({
      proposer: { name: 'Example', url: 'https://xn--exmple-cua.org' },
      verify: { validation: 'VALID', origin: 'https://xn--exmple-cua.org', isScam: false },
    });
    expect(kinds(idn)).toContain('idn_domain');
  });

  it('blocks reserved names unless the domain owns them', () => {
    const impostor = proposal({
      proposer: { name: 'Vigil Support', url: 'https://app.example.org' },
    });
    expect(assessProposal(impostor, context()).outcome).toBe('blocked');
    expect(kinds(impostor)).toContain('reserved_name');
  });

  it('blocks a required chain Vigil does not know', () => {
    const input = proposal({
      requiredNamespaces: { eip155: { chains: ['eip155:56'], methods: [], events: [] } },
    });
    const finding = assessProposal(input, context()).findings.find(
      (f) => f.kind === 'chain_unknown',
    );
    expect(finding).toEqual({ kind: 'chain_unknown', severity: 'blocked', chainId: 56 });
  });

  it('blocks a required mainnet chain in testnet mode with the turn-on message', () => {
    const input = proposal({
      requiredNamespaces: { eip155: { chains: ['eip155:1'], methods: [], events: [] } },
    });
    const finding = assessProposal(input, context()).findings.find(
      (f) => f.kind === 'chain_other_mode',
    );
    expect(finding).toEqual({ kind: 'chain_other_mode', severity: 'blocked', chainId: 1 });
  });

  it('blocks a known chain that is switched off', () => {
    const input = proposal({
      requiredNamespaces: { eip155: { chains: ['eip155:421614'], methods: [], events: [] } },
    });
    expect(kinds(input)).toContain('chain_unknown');
  });

  it('drops optional chains it cannot serve without blocking', () => {
    const input = proposal({
      optionalNamespaces: {
        eip155: {
          chains: ['eip155:1', 'eip155:84532', 'eip155:56'],
          methods: ['eth_sign'],
          events: [],
        },
      },
    });
    const result = assessProposal(input, context());
    expect(result.outcome).toBe('safe');
    expect(result.approvedChains).toEqual([11155111, 84532]);
  });

  it('reads chains from namespace keys such as eip155:11155111', () => {
    const input = proposal({
      requiredNamespaces: {
        'eip155:11155111': { methods: ['personal_sign'], events: [] },
      },
    });
    expect(assessProposal(input, context()).approvedChains).toEqual([11155111]);
  });

  it('blocks a proposal with no eip155 namespace or a required foreign one', () => {
    const none = proposal({ requiredNamespaces: {}, optionalNamespaces: {} });
    expect(kinds(none)).toContain('unsupported_namespace');
    const foreign = proposal({
      requiredNamespaces: {
        eip155: { chains: ['eip155:11155111'], methods: [], events: [] },
        solana: { chains: ['solana:1'], methods: [], events: [] },
      },
    });
    expect(kinds(foreign)).toContain('unsupported_namespace');
  });

  it('blocks when there is no signing account', () => {
    const result = assessProposal(proposal(), context({ signingAccounts: [] }));
    expect(result.outcome).toBe('blocked');
    expect(result.findings.map((f) => f.kind)).toContain('no_signing_account');
  });

  it('blocks a metadata URL that is not a web origin', () => {
    const input = proposal({
      proposer: { name: 'Example', url: 'javascript:alert(1)' },
      verify: { validation: 'UNKNOWN', origin: '', isScam: false },
    });
    expect(kinds(input)).toContain('invalid_origin');
  });

  it('checks the phishing list against the Verify origin as well as the claimed URL', () => {
    const input = proposal({
      proposer: { name: 'Example', url: 'https://app.example.org' },
      verify: { validation: 'VALID', origin: 'https://evil.example.net', isScam: false },
    });
    const ctx = context({ phishing: listFor(['evil.example.net']) });
    expect(kinds(input, ctx)).toContain('phishing');
  });
});

describe('buildApproval', () => {
  it('approves one account on every approved chain with the requested methods', () => {
    const input = proposal({
      requiredNamespaces: {
        eip155: {
          chains: ['eip155:11155111'],
          methods: ['personal_sign'],
          events: ['chainChanged'],
        },
      },
      optionalNamespaces: {
        eip155: {
          chains: ['eip155:84532'],
          methods: ['eth_signTypedData_v4', 'eth_sign', 'wallet_watchAsset', 'bad method!'],
          events: ['accountsChanged', 'somethingElse'],
        },
      },
    });
    const assessment = assessProposal(input, context());
    expect(buildApproval(assessment, account)).toEqual({
      eip155: {
        chains: ['eip155:11155111', 'eip155:84532'],
        accounts: [`eip155:11155111:${account}`, `eip155:84532:${account}`],
        methods: ['personal_sign', 'eth_signTypedData_v4', 'eth_sign', 'wallet_watchAsset'],
        events: ['chainChanged', 'accountsChanged'],
      },
    });
  });

  it('refuses to build an approval for a blocked assessment', () => {
    const assessment = assessProposal(proposal(), context({ signingAccounts: [] }));
    expect(() => buildApproval(assessment, account)).toThrow('blocked');
  });

  it('refuses an account that is not a signing account of the assessment', () => {
    const assessment = assessProposal(proposal(), context());
    expect(() => buildApproval(assessment, '0x0000000000000000000000000000000000000001')).toThrow(
      'account',
    );
  });
});

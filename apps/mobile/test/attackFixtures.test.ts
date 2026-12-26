import { walletIdOf } from './fakes/wallets';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseRecipient } from '../src/address/address';
import { createClipboardGuard } from '../src/address/clipboard';
import { parsePaymentCode } from '../src/address/eip681';
import type { NetworkContext } from '../src/walletconnect/chains';
import { findListedToken } from '../src/tokens/lists';
import { classifyToken, suspiciousTokenName } from '../src/tokens/classify';
import { analyzeRecipient } from '../src/send/recipient';
import { interpretScan } from '../src/send/scan';
import type { SigningOutcome, SigningService } from '../src/signing/types';
import { PhishingList } from '../src/walletconnect/phishing';
import { assessProposal, buildApproval, type ProposalInput } from '../src/walletconnect/proposal';
import {
  RequestCoordinator,
  type RefusalInfo,
  type RpcResponse,
  type SessionView,
  type ToastCode,
  type WatchAssetPrompt,
} from '../src/walletconnect/requests';

// Runs the fixtures that the Rust policy harness leaves to the app (fixtures/attacks/README.md)
// through the app's own checks and compares the outcome with what each fixture expects.

type Verdict = 'safe' | 'caution' | 'blocked' | 'refused';

interface Fixture {
  id: string;
  role: 'attack' | 'control';
  kind: string;
  input: unknown;
  context?: { now?: string; known_tokens?: { address: string; symbol: string }[] };
  expected: { verdict: Verdict; reasons: string[]; summary: Record<string, unknown> };
}

interface AddressPair {
  source: 'history' | 'address_book' | 'clipboard';
  known: string;
  candidate: string;
}
interface TokenMetadata {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
}
interface WalletConnectEvent {
  event: 'session_proposal' | 'session_request';
  id: number;
  topic?: string;
  params: {
    proposer?: { metadata: { name: string; url: string } };
    requiredNamespaces?: ProposalInput['requiredNamespaces'];
    optionalNamespaces?: ProposalInput['optionalNamespaces'];
    request?: { method: string; params: unknown; expiryTimestamp?: number };
    chainId?: string;
  };
  verifyContext: { verified: { origin: string; validation: 'VALID' | 'INVALID' | 'UNKNOWN' } };
}

const casesDirectory = join(__dirname, '..', '..', '..', 'fixtures', 'attacks', 'cases');
const defaultNow = 1_796_688_000;
const user = '0x00000000000000000000000000000000000A11cE';
const sepolia = 11_155_111;

const allCases: Fixture[] = readdirSync(casesDirectory)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(casesDirectory, name), 'utf8')) as Fixture);

const ofKind = (kind: string): Fixture[] => allCases.filter((fixture) => fixture.kind === kind);
const nowOf = (fixture: Fixture): number => Number(fixture.context?.now ?? defaultNow);
const label = (fixture: Fixture): [string, Fixture] => [fixture.id, fixture];

// The fixtures write a revealed control character as [U+XXXX]; the app draws it with angle marks.
const inFixtureNotation = (text: string): string =>
  text.replace(/\u27e8(U\+[0-9A-F]{4,6})\u27e9/gu, '[$1]');
const hiddenCharacter = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;

const testnet: NetworkContext = { mode: 'testnet', enabledChainIds: new Set([sepolia]) };

describe('address pairs', () => {
  const pairs = ofKind('address_pair');
  const fromBook = pairs.filter((fixture) => (fixture.input as AddressPair).source !== 'clipboard');

  function analyse(fixture: Fixture) {
    const pair = fixture.input as AddressPair;
    const candidate = parseRecipient(pair.candidate);
    if (candidate.kind !== 'address') throw new Error(`${fixture.id}: candidate does not parse`);
    const analysis = analyzeRecipient(candidate.address, {
      contacts: pair.source === 'address_book' ? [{ name: 'Bob', address: pair.known }] : [],
      recents:
        pair.source === 'history'
          ? [{ address: pair.known, lastUsedAt: nowOf(fixture) * 1000 - 86_400_000, count: 1 }]
          : [],
      own: [],
      tokenContracts: [],
      code: { kind: 'agree', value: '0x' },
      ens: null,
      clipboardMismatch: null,
      now: nowOf(fixture) * 1000,
    });
    return { candidate: candidate.address, analysis };
  }

  it.each(fromBook.filter((fixture) => fixture.role === 'attack').map(label))(
    '%s needs an acknowledgement and names the address it imitates',
    (_id, fixture) => {
      const { analysis } = analyse(fixture);
      expect(analysis.status).toMatchObject({
        kind: 'similar',
        of: { address: fixture.expected.summary['resembles'] },
      });
      expect(analysis.cautions).toContain('address_lookalike');
      expect(analysis.acknowledgement).toBe(true);
    },
  );

  it.each(fromBook.filter((fixture) => fixture.role === 'control').map(label))(
    '%s raises nothing and shows the address checksummed',
    (_id, fixture) => {
      const { candidate, analysis } = analyse(fixture);
      expect(candidate).toBe(fixture.expected.summary['candidate']);
      expect(analysis.status.kind).not.toBe('similar');
      expect(analysis.cautions).toEqual([]);
      expect(analysis.acknowledgement).toBe(false);
    },
  );

  it.each(
    pairs.filter((fixture) => (fixture.input as AddressPair).source === 'clipboard').map(label),
  )('%s names the copied address and needs attention', (_id, fixture) => {
    const pair = fixture.input as AddressPair;
    const candidate = parseRecipient(pair.candidate);
    if (candidate.kind !== 'address') throw new Error(`${fixture.id}: candidate does not parse`);
    const guard = createClipboardGuard(() => nowOf(fixture) * 1000);
    guard.remember(pair.known);
    guard.notePaste(candidate.address);
    const analysis = analyzeRecipient(candidate.address, {
      contacts: [],
      recents: [],
      own: [],
      tokenContracts: [],
      code: { kind: 'agree', value: '0x' },
      ens: null,
      clipboardMismatch: guard.mismatchFor(candidate.address),
      now: nowOf(fixture) * 1000,
    });
    expect(analysis.status).toEqual({ kind: 'clipboard-mismatch', copied: pair.known });
    expect(analysis.cautions).toEqual(fixture.expected.reasons);
  });
});

describe('QR payloads', () => {
  const codes = ofKind('qr_payload');

  it.each(codes.filter((fixture) => fixture.expected.verdict !== 'safe').map(label))(
    '%s is not opened or prefilled',
    (_id, fixture) => {
      const text = (fixture.input as { text: string }).text;
      expect(parsePaymentCode(text)).toEqual({ kind: 'rejected' });
      expect(interpretScan(text, 'testnet').kind).toBe('error');
    },
  );

  it.each(codes.filter((fixture) => fixture.expected.verdict === 'safe').map(label))(
    '%s prefills exactly what the fixture decodes to',
    (_id, fixture) => {
      const { summary } = fixture.expected;
      const text = (fixture.input as { text: string }).text;
      const code = parsePaymentCode(text);
      if (code.kind !== 'payment') throw new Error(`${fixture.id}: not a payment`);
      expect(code.recipient).toBe(summary['to'] ?? summary['recipient']);
      expect(code.token).toBe(summary['token']);
      const amount = summary['value'] ?? summary['amount'];
      expect(code.value).toBe(amount === undefined ? undefined : BigInt(amount as string));
      expect(code.ignoredFees).toBe(false);
      expect(interpretScan(text, 'testnet').kind).toBe('send');
    },
  );
});

describe('deep links', () => {
  // The decision on a pairing link belongs to the Rust parser. The app's job is to hand the
  // link over unchanged and to never act on it any other way.
  it.each(ofKind('deep_link').map(label))('%s reaches the Rust parser verbatim', (_id, fixture) => {
    const { url } = fixture.input as { url: string };
    expect(interpretScan(url, 'testnet')).toEqual({ kind: 'walletconnect', uri: url });
  });
});

describe('token metadata', () => {
  const tokens = ofKind('token_metadata');
  const classify = (fixture: Fixture, choice?: 'shown' | 'hidden') => {
    const { address, name, symbol, decimals } = fixture.input as TokenMetadata;
    return classifyToken({ chainId: sepolia, address, name, symbol, decimals }, choice);
  };
  const attacks = tokens.filter((fixture) => fixture.role === 'attack');

  it.each(attacks.map(label))('%s is hidden until the user chooses to show it', (_id, fixture) => {
    expect(classify(fixture).visible).toBe(false);
  });

  it.each(attacks.map(label))('%s never reaches a screen as raw invisible text', (_id, fixture) => {
    const view = classify(fixture, 'shown');
    for (const text of [view.symbol, view.name, view.displayName, view.rawName]) {
      expect(text).not.toMatch(hiddenCharacter);
    }
  });

  it.each(attacks.filter((fixture) => fixture.expected.reasons.includes('control_characters')))(
    'reveals the hidden character of $id as the fixture shows it',
    (fixture) => {
      const view = classify(fixture, 'shown');
      const shown = fixture.expected.summary['name'] ?? fixture.expected.summary['symbol'];
      const text = fixture.expected.summary['name'] === undefined ? view.symbol : view.name;
      expect(inFixtureNotation(text)).toBe(shown);
    },
  );

  it.each(attacks.filter((fixture) => fixture.expected.summary['links_rendered'] === false))(
    'replaces the link text of $id with a fixed label',
    (fixture) => {
      const view = classify(fixture, 'shown');
      expect(view.reason).toBe('suspicious');
      expect(view.displayName).toBe(suspiciousTokenName);
    },
  );

  it.each(tokens.filter((fixture) => fixture.role === 'control').map(label))(
    '%s is shown as the contract reports it and is not flagged',
    (_id, fixture) => {
      const view = classify(fixture, 'shown');
      const { name, symbol } = fixture.input as TokenMetadata;
      expect(view.visible).toBe(true);
      expect(['unlisted', null]).toContain(view.reason);
      expect(view.lookalikeOf).toBeNull();
      expect(view.symbol).toBe(symbol);
      // A listed token is drawn with the list's name, so only an unlisted one keeps its own.
      if (!view.listed) expect(view.name).toBe(name);
    },
  );
});

describe('WalletConnect proposals', () => {
  const proposals = ofKind('walletconnect_request').filter(
    (fixture) => (fixture.input as WalletConnectEvent).event === 'session_proposal',
  );
  const outcomeOf: Record<Verdict, string> = {
    safe: 'safe',
    caution: 'caution',
    blocked: 'blocked',
    refused: 'blocked',
  };

  function assess(fixture: Fixture, originOverride?: string) {
    const { params, verifyContext } = fixture.input as WalletConnectEvent;
    const metadata = params.proposer?.metadata ?? { name: '', url: '' };
    const now = nowOf(fixture);
    const phishing = PhishingList.fromSnapshot({
      block: [],
      allow: [],
      cursor: 'snapshot',
      sourceUpdatedAt: now,
    });
    return assessProposal(
      {
        proposer: originOverride === undefined ? metadata : { ...metadata, url: originOverride },
        verify: {
          validation: verifyContext.verified.validation,
          origin: originOverride ?? verifyContext.verified.origin,
          isScam: false,
        },
        requiredNamespaces: params.requiredNamespaces ?? {},
        optionalNamespaces: params.optionalNamespaces ?? {},
      },
      { now, phishing, knownDomains: [], network: testnet, signingAccounts: [user] },
    );
  }

  it.each(proposals.map(label))('%s gets the verdict the fixture expects', (_id, fixture) => {
    const assessment = assess(fixture);
    expect(assessment.outcome).toBe(outcomeOf[fixture.expected.verdict]);
    const kinds = assessment.findings.map((finding) => finding.kind);
    for (const reason of fixture.expected.reasons) expect(kinds).toContain(reason);
    if (fixture.role === 'control') {
      expect(kinds).toEqual(['verify_valid']);
      expect(assessment.host).toBe(new URL(fixture.expected.summary['origin'] as string).host);
    }
  });

  it.each(proposals.filter((fixture) => fixture.expected.verdict === 'refused').map(label))(
    '%s can never be approved',
    (_id, fixture) => {
      expect(() => buildApproval(assess(fixture), user)).toThrow('blocked');
    },
  );

  it('flags a dapp that sends the Cyrillic form of the domain instead of the punycode form', () => {
    const homoglyph = proposals.find((fixture) => fixture.id === 'd1-homoglyph-domain-proposal');
    if (homoglyph === undefined) throw new Error('fixture missing');
    const assessment = assess(homoglyph, `https://ex${String.fromCharCode(0x430)}mple.org`);
    expect(assessment.findings.map((finding) => finding.kind)).toContain('idn_domain');
  });
});

describe('WalletConnect session requests', () => {
  const requests = ofKind('walletconnect_request').filter(
    (fixture) => (fixture.input as WalletConnectEvent).event === 'session_request',
  );
  const byId = (id: string): Fixture => {
    const found = requests.find((fixture) => fixture.id === id);
    if (found === undefined) throw new Error(`fixture ${id} missing`);
    return found;
  };

  const knownChains: SessionView = {
    topic: 'aaaaaaaaa3f6df2f0b9feac02a84a86b27b4e82298d07bac979af3ab8ea35ca9',
    domain: 'app.example.org',
    account: user,
    walletId: walletIdOf(1),
    chains: [sepolia],
    verified: true,
    verifiedHost: 'app.example.org',
    claimedHost: 'app.example.org',
  };

  interface Run {
    responses: RpcResponse[];
    refusals: RefusalInfo[];
    toasts: ToastCode[];
    sent: unknown[];
    signed: unknown[];
    prompts: WatchAssetPrompt[];
    switched: number[];
    added: { address: string; hidden: boolean }[];
  }

  async function run(
    fixture: Fixture,
    signing: SigningOutcome = { status: 'rejected' },
    method?: string,
  ): Promise<Run> {
    const event = fixture.input as WalletConnectEvent;
    const request = event.params.request;
    if (request === undefined) throw new Error(`${fixture.id}: no request`);
    const result: Run = {
      responses: [],
      refusals: [],
      toasts: [],
      sent: [],
      signed: [],
      prompts: [],
      switched: [],
      added: [],
    };
    const signer: SigningService = {
      sendTransaction: (call) => {
        result.sent.push(call);
        return Promise.resolve(signing);
      },
      signPersonalMessage: (call) => {
        result.signed.push(call);
        return Promise.resolve(signing);
      },
      signTypedData: () => Promise.resolve(signing),
    };
    const coordinator = new RequestCoordinator({
      signerFor: () => Promise.resolve(walletIdOf(1)),
      nowSeconds: () => nowOf(fixture),
      sessions: {
        get: () => knownChains,
        switchChain: (_topic, chainId) => {
          result.switched.push(chainId);
          return Promise.resolve();
        },
      },
      network: () => testnet,
      phishing: () =>
        PhishingList.fromSnapshot({ block: [], allow: [], cursor: '1', sourceUpdatedAt: 0 }),
      endSession: () => Promise.resolve(),
      respond: (_topic, _id, response) => {
        result.responses.push(response);
        return Promise.resolve();
      },
      signing: signer,
      presenter: {
        showRefusal: (info) => {
          result.refusals.push(info);
          return Promise.resolve();
        },
        confirmWatchAsset: (prompt) => {
          result.prompts.push(prompt);
          return Promise.resolve('add');
        },
        toast: (code) => {
          result.toasts.push(code);
        },
      },
      tokens: {
        // A contract that reports whatever symbol the dapp claims, as a spoofing token would.
        onChainInfo: () => {
          const options = (request.params as { options?: { symbol: string; decimals: number } })
            .options;
          return Promise.resolve(
            options === undefined ? null : { symbol: options.symbol, decimals: options.decimals },
          );
        },
        listedToken: (chainId, address) => {
          const listed = findListedToken(chainId, address);
          return Promise.resolve(listed === undefined ? null : { symbol: listed.symbol });
        },
        add: (_chainId, address, hidden) => {
          result.added.push({ address, hidden });
          return Promise.resolve();
        },
      },
    });
    coordinator.handle({
      topic: event.topic ?? knownChains.topic,
      id: event.id,
      chainId: event.params.chainId ?? `eip155:${String(sepolia)}`,
      method: method ?? request.method,
      params: request.params,
      ...(request.expiryTimestamp === undefined
        ? {}
        : { expiryTimestamp: request.expiryTimestamp }),
    });
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    return result;
  }

  const errorCode = (response: RpcResponse | undefined): number | undefined =>
    response !== undefined && 'error' in response ? response.error.code : undefined;

  it('answers an expired request with 5000 and never reaches the signer', async () => {
    const outcome = await run(byId('d5-expired-session-request'), {
      status: 'signed',
      result: '0xsignature',
    });
    expect(outcome.responses.map(errorCode)).toEqual([5000]);
    expect(outcome.toasts).toEqual(['request_expired']);
    expect([...outcome.sent, ...outcome.signed]).toEqual([]);
  });

  it('refuses a chain it does not know with 4902 and does not switch', async () => {
    const fixture = byId('d3-add-unknown-chain');
    const outcome = await run(fixture);
    expect(outcome.responses.map(errorCode)).toEqual([4902]);
    expect(outcome.refusals).toMatchObject([
      {
        code: 'chain_unsupported',
        chainId: Number(fixture.expected.summary['requested_chain_id']),
      },
    ]);
    expect(outcome.switched).toEqual([]);
  });

  it('switches to a built-in chain and tells the dapp nothing else', async () => {
    const fixture = byId('control-wc-switch-known-chain');
    const outcome = await run(fixture);
    expect(outcome.switched).toEqual([Number(fixture.expected.summary['requested_chain_id'])]);
    expect(outcome.responses).toEqual([{ result: null }]);
    expect(outcome.toasts).toEqual(['network_switched']);
  });

  it('passes a plain transfer to the signer unchanged and returns only what the signer returns', async () => {
    const fixture = byId('control-wc-native-transfer');
    const outcome = await run(fixture, { status: 'signed', result: '0xhash' });
    expect(outcome.sent).toMatchObject([
      {
        account: user,
        chainId: sepolia,
        transaction: ((fixture.input as WalletConnectEvent).params.request?.params as unknown[])[0],
      },
    ]);
    expect(outcome.responses).toEqual([{ result: '0xhash' }]);
  });

  it('hands the sign-in text to the signer as the exact bytes the dapp sent', async () => {
    const fixture = byId('control-wc-siwe');
    const outcome = await run(fixture, { status: 'signed', result: '0xsignature' });
    const [call] = outcome.signed as { messageHex: string }[];
    expect(Buffer.from(call?.messageHex ?? '', 'hex').toString('utf8')).toBe(
      fixture.expected.summary['text'],
    );
  });

  it('asks before adding a token that is on the list and adds it visible', async () => {
    const fixture = byId('control-wc-watch-listed-token');
    const outcome = await run(fixture);
    expect(outcome.prompts).toMatchObject([
      { kind: 'listed', address: fixture.expected.summary['token'], symbol: 'USDC' },
    ]);
    expect(outcome.added).toEqual([{ address: fixture.expected.summary['token'], hidden: false }]);
  });

  // Fixture d4: a contract that calls itself USDC at an address that is not USDC. The wallet
  // spec reserves the symbol-mismatch sheet for a token that is on a list under another
  // symbol; a token on no list gets the unlisted sheet and goes to Hidden, so it is never
  // shown as USDC.
  it('shows the unlisted sheet for a lookalike that is on no list', async () => {
    const outcome = await run(byId('d4-watch-asset-spoofed-symbol'));
    expect(outcome.prompts.map((prompt) => prompt.kind)).toEqual(['unlisted']);
  });

  it('adds an unlisted lookalike to the hidden list only', async () => {
    const fixture = byId('d4-watch-asset-spoofed-symbol');
    const outcome = await run(fixture);
    expect(outcome.added).toEqual([{ address: fixture.expected.summary['token'], hidden: true }]);
  });

  it.each([
    ['eth_sign', 'eth_sign_refused'],
    ['eth_signTypedData_v3', 'old_typed_data_refused'],
  ])('refuses %s over WalletConnect and never reaches the signer', async (method, code) => {
    const outcome = await run(
      byId('x6-safe-tx-delegatecall-over-walletconnect'),
      { status: 'signed', result: '0xsignature' },
      method,
    );
    expect(outcome.responses.map(errorCode)).toEqual([4200]);
    expect(outcome.refusals).toMatchObject([{ code, method }]);
    expect([...outcome.sent, ...outcome.signed]).toEqual([]);
  });

  it.each(
    requests
      .filter((fixture) =>
        ['eth_sendTransaction', 'personal_sign'].includes(
          (fixture.input as WalletConnectEvent).params.request?.method ?? '',
        ),
      )
      .map(label),
  )('%s gives the dapp no result when the signer does not sign', async (_id, fixture) => {
    const outcome = await run(fixture, { status: 'refused' });
    expect(outcome.responses.filter((response) => 'result' in response)).toEqual([]);
  });
});

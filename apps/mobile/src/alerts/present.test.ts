import { alertsCopy } from '../copy/alerts';
import { registrySpenderNames, setSpenderNames } from '../approvals/spenderName';
import { kitSpenderNames } from '../dev/kitSpenderNames';
import { nameOf, presentAlert, victimsOf } from './present';
import type { Alert } from './types';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const usdt = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    key: 'k',
    kind: 'contract_hacked',
    level: 'red',
    chainId: 1,
    address: spender,
    role: 'spender',
    nonce: '',
    flagId: '1',
    blockNumber: 1n,
    facts: {},
    state: 'open',
    count: 1,
    firstSeenMs: 0,
    lastSeenMs: 0,
    handledAtMs: null,
    expectedUntilMs: null,
    ...overrides,
  };
}

describe('nameOf', () => {
  it('uses the short address for a contract that is not on a compiled-in list', () => {
    expect(nameOf(alert())).toBe('0x5290…9EE7');
  });

  it('names Permit2 and listed tokens, and nothing the server said', () => {
    expect(nameOf(alert({ address: '0x000000000022D473030F116dDEE9F6B43aC78BA3' }))).toBe(
      'Permit2',
    );
    expect(nameOf(alert({ role: 'token', address: usdt }))).toBe('USDT');
    expect(nameOf(alert({ facts: { name: 'Totally Safe Bank' } }))).not.toContain('Safe Bank');
  });
});

describe('victimsOf', () => {
  it('reads a whole number of victims and nothing else', () => {
    expect(victimsOf(alert({ facts: { victims: 31 } }))).toBe(31);
    expect(victimsOf(alert({ facts: { victims: -1 } }))).toBeNull();
    expect(victimsOf(alert({ facts: { victims: 1.5 } }))).toBeNull();
    expect(victimsOf(alert({ facts: { victims: '31' } }))).toBeNull();
    expect(victimsOf(alert())).toBeNull();
  });
});

describe('presentAlert', () => {
  it('words a burst and a list entry as the spec does', () => {
    expect(presentAlert(alert({ facts: { victims: 31 } }), null)).toMatchObject({
      title: alertsCopy.red.burstTitle('0x5290…9EE7'),
      tone: 'critical',
    });
    expect(presentAlert(alert({ facts: { reference: 'list-3' } }), null).title).toBe(
      alertsCopy.red.listTitle('0x5290…9EE7'),
    );
  });

  it('puts the figure the chain gave in the sentence, never the server figure', () => {
    const shown = presentAlert(alert({ facts: { victims: 3, amount: '999999' } }), {
      amount: '2,950',
      symbol: 'USDC',
    });
    expect(shown.body).toBe(alertsCopy.red.body('2,950', 'USDC'));
    expect(shown.body).not.toContain('999999');
    expect(presentAlert(alert(), null).body).toBe(alertsCopy.red.bodyUnknown);
  });

  it('words upgrades and owner changes as cautions', () => {
    expect(
      presentAlert(alert({ kind: 'contract_upgraded', level: 'caution' }), null),
    ).toMatchObject({
      title: alertsCopy.caution.upgradedTitle('0x5290…9EE7'),
      body: alertsCopy.caution.upgradedBody,
      tone: 'warning',
    });
    expect(
      presentAlert(
        alert({ kind: 'contract_upgraded', level: 'caution', role: 'token', address: usdt }),
        null,
      ).body,
    ).toBe(alertsCopy.caution.tokenBody);
    expect(
      presentAlert(alert({ kind: 'contract_owner_changed', level: 'caution' }), null).title,
    ).toBe(alertsCopy.caution.ownerTitle('0x5290…9EE7'));
  });

  it('words the vault alerts, and a guardian cancel as calm news', () => {
    expect(
      presentAlert(alert({ kind: 'vault_withdrawal_queued', role: 'vault' }), null).title,
    ).toBe(alertsCopy.vault.queuedTitle);
    expect(presentAlert(alert({ kind: 'vault_config_changed', role: 'vault' }), null).title).toBe(
      alertsCopy.vault.configTitle,
    );
    expect(
      presentAlert(
        alert({
          kind: 'vault_config_changed',
          role: 'vault',
          level: 'caution',
          nonce: 'delay_nonce_set:7',
        }),
        null,
      ).title,
    ).toBe(alertsCopy.vault.cancelledTitle);
  });
});

describe('presentAlert, unlimited approval', () => {
  const unlimited = alert({
    kind: 'unlimited_approval',
    level: 'caution',
    token: usdt,
    key: `unlimited_approval|1|${spender.toLowerCase()}|${usdt.toLowerCase()}`,
  });

  it('says who can spend all of which token, from the compiled-in token list only', () => {
    expect(presentAlert(unlimited, null)).toEqual({
      title: alertsCopy.unlimited.title,
      body: alertsCopy.unlimited.body('0x5290…9EE7', 'USDT'),
      tone: 'warning',
    });
  });

  it('says tokens when the token is not on a list, never a name the feed supplied', () => {
    const unknown = alert({
      ...unlimited,
      token: '0x1111111111111111111111111111111111111111',
      facts: { symbol: 'FREE' },
    });
    expect(presentAlert(unknown, null).body).toBe(
      alertsCopy.unlimited.body('0x5290…9EE7', alertsCopy.unlimited.anyToken),
    );
  });
});

describe('nameOf with a name source installed', () => {
  afterEach(() => {
    setSpenderNames(registrySpenderNames);
  });

  it('uses the source for a spender and the short address when it has no name', () => {
    setSpenderNames(kitSpenderNames);
    const named = '0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE' as const;
    expect(nameOf(alert({ address: named, chainId: 8453 }))).toBe('FastBridge');
    expect(nameOf(alert())).toBe('0x5290…9EE7');
  });
});

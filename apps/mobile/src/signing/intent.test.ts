import { buildIntent, intentChips, type IntentAsset, type IntentDraft } from './intent';

const usdc: IntentAsset = {
  key: 'usdc',
  symbol: 'USDC',
  decimals: 6,
  ref: { kind: 'erc20', token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
};
const eth: IntentAsset = { key: 'native', symbol: 'ETH', decimals: 18, ref: { kind: 'native' } };
const assets = [eth, usdc];
const friend = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

describe('intent chips', () => {
  it('lists the five answers in order, ending with Not sure', () => {
    expect(intentChips.map((chip) => chip.label)).toEqual([
      'Send',
      'Swap',
      'Approve',
      'Sign in',
      'Not sure',
    ]);
  });
});

describe('buildIntent', () => {
  it('builds a send with exact base units', () => {
    const draft: IntentDraft = {
      kind: 'send',
      asset: 'usdc',
      recipient: friend,
      amount: '1,250.5',
    };
    expect(buildIntent(draft, assets)).toEqual({
      ok: true,
      intent: { kind: 'send', asset: usdc.ref, recipient: friend, amount: '1250500000' },
    });
  });

  it('rejects a send with a bad recipient, no amount or too many decimals', () => {
    const base = { kind: 'send', asset: 'usdc', recipient: friend, amount: '1' } as const;
    expect(buildIntent({ ...base, recipient: '0x12' }, assets)).toMatchObject({
      ok: false,
      errors: { recipient: 'invalid' },
    });
    expect(buildIntent({ ...base, amount: '' }, assets)).toMatchObject({
      ok: false,
      errors: { amount: 'invalid' },
    });
    expect(buildIntent({ ...base, amount: '0' }, assets)).toMatchObject({
      ok: false,
      errors: { amount: 'invalid' },
    });
    expect(buildIntent({ ...base, amount: '1.1234567' }, assets)).toMatchObject({
      ok: false,
      errors: { amount: 'too-many-decimals' },
    });
  });

  it('takes a recipient copied with invisible direction marks around it', () => {
    expect(
      buildIntent(
        { kind: 'send', asset: 'usdc', recipient: `\u200e${friend}\u200f`, amount: '1' },
        assets,
      ),
    ).toMatchObject({ ok: true, intent: { recipient: friend } });
  });

  it('rejects a recipient with a wrong checksum', () => {
    const wrong = friend.replace('Aeb', 'aeB');
    expect(
      buildIntent({ kind: 'send', asset: 'usdc', recipient: wrong, amount: '1' }, assets),
    ).toMatchObject({ ok: false, errors: { recipient: 'invalid' } });
  });

  it('builds a swap with an optional at-least amount in the asset it names', () => {
    expect(
      buildIntent(
        { kind: 'swap', sell: 'usdc', sellAmount: '100', buy: 'native', buyMin: '0.02' },
        assets,
      ),
    ).toEqual({
      ok: true,
      intent: {
        kind: 'swap',
        sell: usdc.ref,
        sellAmount: '100000000',
        buy: eth.ref,
        buyMin: '20000000000000000',
      },
    });
    expect(
      buildIntent(
        { kind: 'swap', sell: 'usdc', sellAmount: '1', buy: 'native', buyMin: '' },
        assets,
      ),
    ).toMatchObject({ ok: true, intent: { buyMin: null } });
  });

  it('refuses a swap of an asset for itself', () => {
    expect(
      buildIntent({ kind: 'swap', sell: 'usdc', sellAmount: '1', buy: 'usdc', buyMin: '' }, assets),
    ).toMatchObject({ ok: false, errors: { buy: 'same-asset' } });
  });

  it('builds an approve with or without an amount', () => {
    expect(buildIntent({ kind: 'approve', asset: 'usdc', amount: '' }, assets)).toEqual({
      ok: true,
      intent: { kind: 'approve', asset: usdc.ref, amount: null },
    });
    expect(buildIntent({ kind: 'approve', asset: 'usdc', amount: '5' }, assets)).toEqual({
      ok: true,
      intent: { kind: 'approve', asset: usdc.ref, amount: '5000000' },
    });
  });

  it('needs nothing for sign in and not sure', () => {
    expect(buildIntent({ kind: 'sign_in' }, assets)).toEqual({
      ok: true,
      intent: { kind: 'sign_in' },
    });
    expect(buildIntent({ kind: 'not_sure' }, assets)).toEqual({
      ok: true,
      intent: { kind: 'not_sure' },
    });
  });

  it('fails when the chosen asset is not in the list', () => {
    expect(buildIntent({ kind: 'approve', asset: 'nope', amount: '' }, assets)).toMatchObject({
      ok: false,
      errors: { asset: 'missing' },
    });
  });
});

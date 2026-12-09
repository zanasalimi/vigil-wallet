import { fireEvent, render, screen } from '@testing-library/react-native';

import { copy } from '../../copy/copy';
import { SigningPromptHost } from './SigningPromptHost';
import { createPromptBus } from './promptBus';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const requester = { kind: 'dapp', domain: 'app.example.org', verified: true } as const;
const token = '0x2222222222222222222222222222222222222222';
const assets = [
  { key: 'native', symbol: 'ETH', decimals: 18, ref: { kind: 'native' } },
  { key: 'usdc', symbol: 'USDC', decimals: 6, ref: { kind: 'erc20', token } },
] as const;
const recipient = '0x1111111111111111111111111111111111111111';

async function showIntent() {
  const bus = createPromptBus();
  const answer = bus.prompts.askIntent({
    requester,
    subject: 'transaction',
    chainId: 1,
    assets,
    previous: null,
  });
  await render(<SigningPromptHost bus={bus} />);
  return { bus, answer };
}

describe('intent card', () => {
  it('keeps Continue disabled until a choice is made', async () => {
    await showIntent();
    expect(screen.getByTestId('intent-continue').props['accessibilityState']).toMatchObject({
      disabled: true,
    });
  });

  it('answers "Not sure"', async () => {
    const { answer } = await showIntent();
    await fireEvent.press(screen.getByTestId('intent-chip-not_sure'));
    await fireEvent.press(screen.getByTestId('intent-continue'));
    expect(await answer).toEqual({ kind: 'not_sure' });
  });

  it('answers "Sign in"', async () => {
    const { answer } = await showIntent();
    await fireEvent.press(screen.getByTestId('intent-chip-sign_in'));
    await fireEvent.press(screen.getByTestId('intent-continue'));
    expect(await answer).toEqual({ kind: 'sign_in' });
  });

  it('builds a send answer in exact base units', async () => {
    const { answer } = await showIntent();
    await fireEvent.press(screen.getByTestId('intent-chip-send'));
    await fireEvent.press(screen.getByTestId('intent-asset-usdc'));
    await fireEvent.changeText(screen.getByTestId('intent-recipient'), recipient);
    await fireEvent.changeText(screen.getByTestId('intent-amount'), '1.5');
    await fireEvent.press(screen.getByTestId('intent-continue'));
    expect(await answer).toEqual({
      kind: 'send',
      asset: { kind: 'erc20', token },
      recipient,
      amount: '1500000',
    });
  });

  it('shows what is wrong and does not answer', async () => {
    const { bus } = await showIntent();
    await fireEvent.press(screen.getByTestId('intent-chip-send'));
    await fireEvent.changeText(screen.getByTestId('intent-recipient'), 'nope');
    await fireEvent.press(screen.getByTestId('intent-continue'));
    expect(screen.getAllByText('Enter a valid value.').length).toBeGreaterThan(0);
    expect(bus.current()?.kind).toBe('intent');
  });

  it('answers null when the request is rejected', async () => {
    const { answer } = await showIntent();
    await fireEvent.press(screen.getByTestId('intent-cancel'));
    expect(await answer).toBeNull();
  });
});

describe('limit card', () => {
  const base = {
    requester,
    chainId: 1,
    token,
    spender: recipient,
    symbol: 'USDC',
    decimals: 6,
    stated: 5_000_000n,
    balance: 12_000_000n,
    isBroad: (amount: bigint) => amount >= 10n ** 18n,
  } as const;

  async function showLimit(
    question:
      | typeof base
      | (Omit<typeof base, 'decimals'> & { decimals: null })
      | (Omit<typeof base, 'symbol'> & { symbol: null }),
  ) {
    const bus = createPromptBus();
    const answer = bus.prompts.limitApproval(question);
    await render(<SigningPromptHost bus={bus} />);
    return { answer };
  }

  it('defaults to the exact amount the user stated', async () => {
    const { answer } = await showLimit(base);
    expect(screen.getByTestId('limit-amount').props['value']).toBe('5');
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(await answer).toEqual({ kind: 'exact', amount: 5_000_000n });
  });

  it('names the token in the question when it is known', async () => {
    await showLimit(base);
    expect(
      screen.getByText(
        'app.example.org asked for unlimited access to your USDC. You can allow only what you need.',
      ),
    ).toBeOnTheScreen();
  });

  it('says "this token" when the app does not know it', async () => {
    await showLimit({ ...base, symbol: null });
    expect(
      screen.getByText(
        'app.example.org asked for unlimited access to this token. You can allow only what you need.',
      ),
    ).toBeOnTheScreen();
  });

  it('fills in the balance on request', async () => {
    const { answer } = await showLimit(base);
    await fireEvent.press(screen.getByTestId('limit-use-balance'));
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(await answer).toEqual({ kind: 'exact', amount: 12_000_000n });
  });

  it('keeps unlimited when the user chooses it', async () => {
    const { answer } = await showLimit(base);
    await fireEvent.press(screen.getByTestId('limit-mode-unlimited'));
    expect(screen.getByTestId('limit-unlimited-warning')).toBeOnTheScreen();
    expect(screen.getByText(copy.signing.limitUnlimitedTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(await answer).toEqual({ kind: 'unlimited' });
  });

  it('rejects an empty or zero amount', async () => {
    await showLimit(base);
    await fireEvent.changeText(screen.getByTestId('limit-amount'), '0');
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(screen.getByText('Enter a valid value.')).toBeOnTheScreen();
  });

  it('refuses a typed amount the core would still call broad, in plain words', async () => {
    const { answer } = await showLimit(base);
    await fireEvent.changeText(screen.getByTestId('limit-amount'), '1000000000000');
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(
      screen.getByText(
        'That is still far more than anyone needs to spend. Enter a smaller amount.',
      ),
    ).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('limit-amount'), '999999999999');
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(await answer).toEqual({ kind: 'exact', amount: 999_999_999_999_000_000n });
  });

  it('explains why an exact amount is not offered when decimals are unknown', async () => {
    await showLimit({ ...base, decimals: null });
    expect(screen.queryByTestId('limit-amount')).toBeNull();
    expect(screen.getByText(/can't limit the amount/)).toBeOnTheScreen();
  });

  it('answers null when closed', async () => {
    const { answer } = await showLimit(base);
    await fireEvent.press(screen.getByTestId('limit-cancel'));
    expect(await answer).toBeNull();
  });
});

describe('notices', () => {
  it('offers to change the answer after a mismatch', async () => {
    const bus = createPromptBus();
    const answer = bus.prompts.mismatch({ requester, intent: { kind: 'not_sure' } });
    await render(<SigningPromptHost bus={bus} />);
    await fireEvent.press(screen.getByTestId('mismatch-change'));
    expect(await answer).toBe('change');
  });

  it('lets the user give up after a mismatch', async () => {
    const bus = createPromptBus();
    const answer = bus.prompts.mismatch({ requester, intent: { kind: 'not_sure' } });
    await render(<SigningPromptHost bus={bus} />);
    await fireEvent.press(screen.getByTestId('mismatch-close'));
    expect(await answer).toBe('close');
  });

  it('says a contract changed and that nothing was sent', async () => {
    const bus = createPromptBus();
    const done = bus.prompts.implementationChanged();
    await render(<SigningPromptHost bus={bus} />);
    expect(screen.getByText(/Nothing was sent/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('changed-close'));
    await done;
  });

  it('shows nothing when no question is waiting', async () => {
    await render(<SigningPromptHost bus={createPromptBus()} />);
    expect(screen.queryByTestId('intent-sheet')).toBeNull();
  });
});

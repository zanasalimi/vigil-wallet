import { fireEvent, render, screen } from '@testing-library/react-native';

import type { WatchAssetPrompt } from '../requests';
import { WatchAssetSheet } from './WatchAssetSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const base = { domain: 'app.example.org', chainId: 1, address, decimals: 6 };

function setup(prompt: WatchAssetPrompt) {
  const onAdd = jest.fn();
  const onCancel = jest.fn();
  return {
    onAdd,
    onCancel,
    view: <WatchAssetSheet visible prompt={prompt} onAdd={onAdd} onCancel={onCancel} />,
  };
}

describe('WatchAssetSheet', () => {
  it('names the token as the kit does when its name differs from its symbol', async () => {
    const { view } = setup({ kind: 'unlisted', ...base, symbol: 'PEPE', name: 'Pepe' });
    await render(view);
    expect(screen.getByText('Pepe (PEPE)')).toBeOnTheScreen();
    expect(screen.getByText(/wants to add Pepe to your list/u)).toBeOnTheScreen();
  });

  it('offers a listed token with its token, network and contract', async () => {
    const { view, onAdd, onCancel } = setup({ kind: 'listed', ...base, symbol: 'USDC' });
    await render(view);
    expect(screen.getByRole('header', { name: 'Add USDC?' })).toBeOnTheScreen();
    expect(screen.getByText('app.example.org wants to add USDC to your list.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Token, USDC')).toBeOnTheScreen();
    expect(screen.getByLabelText('Network, Ethereum')).toBeOnTheScreen();
    expect(screen.getByLabelText('Contract, 0xA0b8…eB48')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('flags a symbol the dapp got wrong and says the list name will be used', async () => {
    const { view } = setup({
      kind: 'symbol_mismatch',
      ...base,
      symbol: 'USDC',
      claimedSymbol: 'USDT',
    });
    await render(view);
    expect(
      screen.getByText(
        'app.example.org calls this token “USDT”, but the token list calls it “USDC”. It will be listed as USDC.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add' })).toBeOnTheScreen();
  });

  it('keeps an unlisted token in Hidden, in the title, the sentence and the button', async () => {
    const { view } = setup({ kind: 'unlisted', ...base, symbol: 'XYZ' });
    await render(view);
    expect(screen.getByRole('header', { name: 'Add XYZ as hidden?' })).toBeOnTheScreen();
    expect(
      screen.getByText(
        "app.example.org wants to add XYZ to your list. It isn't on a token list Vigil trusts, so it stays under Hidden until you choose to show it.",
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add as hidden' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
  });

  it('draws a letter, never a logo, for a token no list knows', async () => {
    const { view } = setup({ kind: 'unlisted', ...base, symbol: 'XYZ' });
    await render(view);
    expect(screen.queryByTestId('token-avatar-logo', { includeHiddenElements: true })).toBeNull();
  });

  it('names the network the token is on', async () => {
    const { view } = setup({ kind: 'listed', ...base, chainId: 8453, symbol: 'USDC' });
    await render(view);
    expect(screen.getByLabelText('Network, Base')).toBeOnTheScreen();
  });

  it('sanitises the dapp-supplied symbol and labels where the request came from', async () => {
    const hidden = String.fromCharCode(0x202e);
    const { view } = setup({
      kind: 'symbol_mismatch',
      ...base,
      symbol: 'USDC',
      claimedSymbol: `US${hidden}DT`,
    });
    await render(view);
    expect(screen.getByText('From app.example.org · not written by Vigil')).toBeOnTheScreen();
    expect(screen.getByText('“USDT”', { exact: false })).toBeOnTheScreen();
  });
});

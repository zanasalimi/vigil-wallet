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
const base = { domain: 'app.example.org', address, decimals: 6 };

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
  it('offers a listed token by its symbol and contract', async () => {
    const { view, onAdd, onCancel } = setup({ kind: 'listed', ...base, symbol: 'USDC' });
    await render(view);
    expect(screen.getByText('Add USDC to your list?')).toBeOnTheScreen();
    expect(screen.getByText('Contract 0xA0b8…eB48')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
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

  it('keeps an unlisted token in Hidden and says so on the button', async () => {
    const { view } = setup({ kind: 'unlisted', ...base, symbol: 'XYZ' });
    await render(view);
    expect(
      screen.getByText("This token isn't on a known list. Vigil will keep it in Hidden."),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add to Hidden' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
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

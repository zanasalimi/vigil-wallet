import { act, fireEvent, render, screen } from '@testing-library/react-native';

import TokenRoute from '../../app/token';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { balanceKey } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import { activeChain } from '../wallet/settings';
import type { WalletServices } from '../wallet/services';

const baseSepolia = 84532;
const ether = 10n ** 18n;
const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true }),
  usePathname: () => '/token',
  useLocalSearchParams: () => ({ chainId: '84532', token: 'native' }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const node = (url: string) =>
  fakeReader(url, {
    head: () => Promise.resolve({ number: 100n, timestamp: 1000n, baseFeePerGas: 10n }),
    balance: () => Promise.resolve(ether),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
  });

/** A wallet that holds ether on Base Sepolia while Sepolia is the network it has open. */
function services(): WalletServices {
  const base = testServices({ access: accessWith([node('a'), node('b')]) });
  base.persona.set((data) => ({
    ...data,
    balances: {
      [balanceKey(baseSepolia, testAccount.address)]: {
        chainId: baseSepolia,
        account: testAccount.address,
        native: ether,
        nativeAgreement: 'agree',
        tokens: [],
        blockNumber: 100n,
        atMs: base.nowMs(),
      },
    },
  }));
  return { ...base, signer: fakeSigner({ kind: 'unavailable' }, [testAccount]) };
}

describe('sending from a token screen', () => {
  it('opens the send on the network of that token, not the one that was open', async () => {
    const wallet = services();
    expect(activeChain(wallet.settings.get()).id).not.toBe(baseSepolia);
    await render(
      <WalletProvider services={wallet}>
        <TokenRoute />
      </WalletProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await fireEvent.press(await screen.findByText('Send'));
    expect(activeChain(wallet.settings.get()).id).toBe(baseSepolia);
    expect(mockPush).toHaveBeenCalledWith(expect.stringContaining('/send'));
  });

  it('names the native coin, so the send opens on it', async () => {
    mockPush.mockClear();
    await render(
      <WalletProvider services={services()}>
        <TokenRoute />
      </WalletProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await fireEvent.press(await screen.findByText('Send'));
    expect(mockPush).toHaveBeenCalledWith('/send?token=native');
  });
});

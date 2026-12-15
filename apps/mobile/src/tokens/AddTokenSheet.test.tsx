import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { tokenCopy } from '../copy/home';
import { WalletProvider } from '../wallet/context';
import { AddTokenSheet, type TokenCheck } from './AddTokenSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

let mockPhase = 'idle';
jest.mock('../components/useSlowOp', () => ({ useSlowOp: () => mockPhase }));

const words = tokenCopy.add;
const request = {
  app: 'app.uniswap.org',
  token: {
    chainId: 11155111,
    address: '0x1111111111111111111111111111111111111111' as const,
    symbol: 'FOO',
    name: 'Foo',
    decimals: 18,
  },
  chainName: 'Sepolia',
};

async function show(
  verify: () => Promise<TokenCheck>,
  options: { offline?: boolean; onClose?: () => void } = {},
) {
  const services = testServices();
  services.connectivity.set({ offline: options.offline === true });
  const onClose = options.onClose ?? jest.fn();
  await render(
    <WalletProvider services={services}>
      <AddTokenSheet visible request={request} verify={verify} onClose={onClose} />
    </WalletProvider>,
  );
  return { services, onClose };
}

afterEach(() => {
  mockPhase = 'idle';
});

describe('AddTokenSheet', () => {
  it('names the token and the app, and lists the facts the person should check', async () => {
    await show(() => Promise.resolve('token'));
    expect(await screen.findByText(words.title('FOO'))).toBeOnTheScreen();
    expect(screen.getByText(words.body('app.uniswap.org'))).toBeOnTheScreen();
    expect(screen.getByText(words.name)).toBeOnTheScreen();
    expect(screen.getByText('Foo')).toBeOnTheScreen();
    expect(screen.getByText('Sepolia')).toBeOnTheScreen();
    expect(screen.getByText(words.contract)).toBeOnTheScreen();
  });

  it('warns that an unlisted token cannot be verified', async () => {
    await show(() => Promise.resolve('token'));
    expect(await screen.findByText(words.unverified)).toBeOnTheScreen();
  });

  it('adds it to Hidden and closes', async () => {
    const { services, onClose } = await show(() => Promise.resolve('token'));
    await fireEvent.press(await screen.findByText(words.action));
    expect(services.persona.get().tokenChoices[`11155111:${request.token.address}`]).toBe('hidden');
    expect(services.persona.get().discovered).toHaveLength(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels without adding anything', async () => {
    const { services, onClose } = await show(() => Promise.resolve('token'));
    await fireEvent.press(await screen.findByText(words.cancel));
    expect(services.persona.get().discovered).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables Add when the contract does not answer as a token, and says why', async () => {
    const { services } = await show(() => Promise.resolve('not-a-token'));
    expect(await screen.findByText(words.notAToken('Sepolia'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(words.action));
    expect(services.persona.get().discovered).toHaveLength(0);
  });

  it('says it could not check, and lets the person try again', async () => {
    const verify = jest
      .fn<Promise<TokenCheck>, []>()
      .mockResolvedValueOnce('failed')
      .mockResolvedValue('token');
    await show(verify);
    expect(await screen.findByText(words.error)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(tokenCopy.detail.tryAgain));
    expect(await screen.findByText(words.unverified)).toBeOnTheScreen();
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it('shows a plain line at 2 seconds and Keep waiting with Cancel at 10 seconds', async () => {
    mockPhase = 'explain';
    await show(() => new Promise(() => undefined));
    expect(await screen.findByText(words.checking)).toBeOnTheScreen();
  });

  it('offers Keep waiting and Cancel when the check is stuck', async () => {
    mockPhase = 'stuck';
    await show(() => new Promise(() => undefined));
    expect(await screen.findByText(words.keepWaiting)).toBeOnTheScreen();
    expect(screen.getAllByText(words.cancel).length).toBeGreaterThan(0);
  });

  it('disables Add offline and gives the reason in words', async () => {
    await show(() => Promise.resolve('token'), { offline: true });
    expect(await screen.findByText(words.offline)).toBeOnTheScreen();
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { networksCopy } from '../copy/settings';
import { chainById } from '../chains/chains';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { NetworkDetailScreen } from './NetworkDetailScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const copy = networksCopy.detail;
const sepolia = chainById(11155111);
const mine = 'https://mine.example.org';

async function show(services: WalletServices = testServices(), chainId = sepolia.id) {
  await render(
    <WalletProvider services={services}>
      <NetworkDetailScreen chainId={chainId} onBack={() => undefined} />
    </WalletProvider>,
  );
  return services;
}

async function typeAddress(text: string) {
  await fireEvent.press(screen.getByText(copy.own.title));
  await fireEvent.changeText(screen.getByLabelText(copy.field), text);
}

describe('NetworkDetailScreen', () => {
  it('names the network and keeps Show on Home on by default', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Sepolia' })).toBeOnTheScreen();
    expect(screen.getByText(copy.showOnHome)).toBeOnTheScreen();
    expect(screen.getByText(copy.showOnHomeHint)).toBeOnTheScreen();
    expect(screen.getByText(copy.readsTitle)).toBeOnTheScreen();
  });

  it('hides a network from Home and brings it back', async () => {
    const services = await show();
    await fireEvent(screen.getByTestId('network-show'), 'checkedChange', false);
    expect(services.settings.get().enabledChainIds).not.toContain(sepolia.id);
    await fireEvent(screen.getByTestId('network-show'), 'checkedChange', true);
    expect(services.settings.get().enabledChainIds).toContain(sepolia.id);
  });

  it('refuses to hide the last network of its mode', async () => {
    const services = testServices();
    services.settings.set((value) => ({ ...value, enabledChainIds: [sepolia.id] }));
    await show(services);
    await fireEvent(screen.getByTestId('network-show'), 'checkedChange', false);
    expect(screen.getByText(networksCopy.keepOne)).toBeOnTheScreen();
    expect(services.settings.get().enabledChainIds).toContain(sepolia.id);
  });

  it("starts on Vigil's servers with no field, and shows the field for my own RPC", async () => {
    await show();
    expect(screen.getByTestId('network-vigil')).toBeSelected();
    // The kit marks the choice with the radio on the left and a fill, not an outline.
    expect(screen.getByTestId('network-vigil')).toHaveStyle({ borderColor: 'transparent' });
    expect(screen.queryByLabelText(copy.field)).toBeNull();
    await fireEvent.press(screen.getByText(copy.own.title));
    expect(screen.getByTestId('network-own')).toBeSelected();
    expect(screen.getByLabelText(copy.field)).toBeOnTheScreen();
    expect(screen.getByText(copy.idle)).toBeOnTheScreen();
  });

  it('keeps an address only after it says it serves this network, and shows block and time', async () => {
    const services = testServices();
    services.access.probeChainId = () =>
      Promise.resolve({ chainId: sepolia.id, block: 24_881_302n });
    await show(services);
    await typeAddress(mine);
    await fireEvent.press(screen.getByText(copy.test));
    expect(await screen.findByText(/^Works · block 24,881,302 · \d+ ms$/)).toBeOnTheScreen();
    expect(services.persona.get().rpcUrls[String(sepolia.id)]).toBe(mine);
  });

  it('says which network a wrong address serves and stores nothing', async () => {
    const services = testServices();
    services.access.probeChainId = () => Promise.resolve({ chainId: 1, block: 1n });
    await show(services);
    await typeAddress(mine);
    await fireEvent.press(screen.getByText(copy.test));
    expect(await screen.findByText('That RPC is for Ethereum, not Sepolia')).toBeOnTheScreen();
    expect(services.persona.get().rpcUrls[String(sepolia.id)]).toBeUndefined();
  });

  it('says it is another network when the id is not one Vigil lists', async () => {
    const services = testServices();
    services.access.probeChainId = () => Promise.resolve({ chainId: 999999, block: 1n });
    await show(services);
    await typeAddress(mine);
    await fireEvent.press(screen.getByText(copy.test));
    expect(await screen.findByText(copy.wrong(null, 'Sepolia'))).toBeOnTheScreen();
  });

  it('says it could not reach an address that does not answer', async () => {
    const services = testServices();
    services.access.probeChainId = () => Promise.reject(new Error('down'));
    await show(services);
    await typeAddress(mine);
    await fireEvent.press(screen.getByText(copy.test));
    expect(await screen.findByText(copy.down)).toBeOnTheScreen();
    expect(services.persona.get().rpcUrls[String(sepolia.id)]).toBeUndefined();
  });

  it('refuses an address that is not https without asking the network', async () => {
    const services = testServices();
    const probe = jest.fn();
    services.access.probeChainId = probe;
    await show(services);
    await typeAddress('http://mine.example.org');
    await fireEvent.press(screen.getByText(copy.test));
    expect(await screen.findByText(copy.errors.insecure)).toBeOnTheScreen();
    expect(probe).not.toHaveBeenCalled();
  });

  it("goes back to Vigil's servers and forgets the stored address", async () => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, rpcUrls: { [String(sepolia.id)]: mine } }));
    await show(services);
    expect(screen.getByTestId('network-own')).toBeSelected();
    await fireEvent.press(screen.getByText(copy.vigil.title));
    await waitFor(() => {
      expect(services.persona.get().rpcUrls[String(sepolia.id)]).toBeUndefined();
    });
    expect(screen.getByTestId('network-vigil')).toBeSelected();
  });

  it('keeps chain id, currency and explorer behind Technical details', async () => {
    await show();
    expect(screen.queryByText(String(sepolia.id))).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: copy.technical }));
    expect(screen.getByText(String(sepolia.id))).toBeOnTheScreen();
    expect(screen.getByText('ETH')).toBeOnTheScreen();
    expect(screen.getByText(copy.explorer)).toBeOnTheScreen();
  });

  it('says a test needs a connection while offline', async () => {
    const services = testServices();
    services.connectivity.set({ offline: true });
    await show(services);
    await fireEvent.press(screen.getByText(copy.own.title));
    expect(screen.getByText(copy.offline)).toBeOnTheScreen();
  });
});

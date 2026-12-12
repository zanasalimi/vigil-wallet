import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { duressCopy } from '../copy/duress';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { DecoyScreen } from './DecoyScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../history/useActivity', () => ({
  useActivity: () => ({ entries: [], status: 'ready' }),
}));

const decoy = '0x52908400098527886E0F7030069857D2E4169EE7';

async function show(services: WalletServices = testServices()) {
  const onSend = jest.fn();
  await render(
    <WalletProvider services={services}>
      <DecoyScreen onBack={jest.fn()} onSend={onSend} />
    </WalletProvider>,
  );
  return { onSend, services };
}

describe('DecoyScreen', () => {
  it('reports that it cannot show the address when the native call is missing', async () => {
    await show();
    expect(await screen.findByText(duressCopy.unavailable)).toBeOnTheScreen();
    expect(screen.queryByTestId('decoy-qr')).toBeNull();
  });

  it('retries the native call', async () => {
    const services = testServices();
    const decoyAddress = jest.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue(decoy);
    services.native = { ...services.native, decoyAddress };
    await show(services);
    await fireEvent.press(await screen.findByText(duressCopy.retry));
    expect(await screen.findByTestId('decoy-qr')).toBeOnTheScreen();
    expect(decoyAddress).toHaveBeenCalledTimes(2);
  });

  it('shows the address, the funding warning and a readiness list that never says decoy', async () => {
    const services = testServices();
    services.native = { ...services.native, decoyAddress: () => Promise.resolve(decoy) };
    await show(services);
    expect(await screen.findByTestId('decoy-qr')).toBeOnTheScreen();
    expect(screen.getByText(duressCopy.receiveBody)).toBeOnTheScreen();
    expect(screen.getByText(duressCopy.readyFunded)).toBeOnTheScreen();
    expect(screen.getByText(duressCopy.readyActivity)).toBeOnTheScreen();
    expect(screen.getByText(duressCopy.readyAge)).toBeOnTheScreen();
    expect(screen.getByText(duressCopy.readyAdvice)).toBeOnTheScreen();
    expect(screen.queryByText(/decoy/i)).toBeNull();
  });

  it('confirms the link before sending from the main account', async () => {
    const services = testServices();
    services.native = { ...services.native, decoyAddress: () => Promise.resolve(decoy) };
    const { onSend } = await show(services);
    await fireEvent.press(await screen.findByTestId('decoy-send'));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText(duressCopy.linkBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(duressCopy.linkChoose));
    expect(onSend).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('decoy-send'));
    await fireEvent.press(screen.getByText(duressCopy.linkSend));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSend).toHaveBeenCalledWith(decoy);
  });
});

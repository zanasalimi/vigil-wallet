import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { networksCopy } from '../copy/settings';
import { RpcAddressSheet, type RpcAddressSheetProps } from './RpcAddressSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const copy = networksCopy.rpc;

function props(over: Partial<RpcAddressSheetProps> = {}): RpcAddressSheetProps {
  return {
    visible: true,
    network: 'Sepolia',
    chainId: 11155111,
    current: undefined,
    offline: false,
    probe: () => Promise.resolve(11155111),
    onSave: jest.fn(),
    onReset: jest.fn(),
    onDismiss: jest.fn(),
    ...over,
  };
}

async function typeAddress(text: string) {
  await fireEvent.changeText(screen.getByLabelText(copy.label), text);
}

afterEach(() => {
  jest.useRealTimers();
});

describe('RpcAddressSheet', () => {
  it('keeps Save off until there is an address, and offers no reset for a built-in one', async () => {
    await render(<RpcAddressSheet {...props()} />);
    expect(screen.getByTestId('rpc-save')).toBeDisabled();
    expect(screen.queryByTestId('rpc-reset')).toBeNull();
  });

  it('saves an address for the right network', async () => {
    const p = props();
    await render(<RpcAddressSheet {...p} />);
    await typeAddress('https://mine.example.org');
    await fireEvent.press(screen.getByTestId('rpc-save'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(p.onSave).toHaveBeenCalledWith('https://mine.example.org');
  });

  it.each([
    ['not a url', copy.errors.invalid],
    ['http://mine.example.org', copy.errors.insecure],
    ['https://me:pw@mine.example.org', copy.errors.credentials],
  ])('refuses %p before asking the network', async (text, message) => {
    const p = props({ probe: jest.fn(() => Promise.resolve(11155111)) });
    await render(<RpcAddressSheet {...p} />);
    await typeAddress(text);
    await fireEvent.press(screen.getByTestId('rpc-save'));
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(p.probe).not.toHaveBeenCalled();
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it('refuses an address that belongs to another network', async () => {
    const p = props({ probe: () => Promise.resolve(1) });
    await render(<RpcAddressSheet {...p} />);
    await typeAddress('https://mine.example.org');
    await fireEvent.press(screen.getByTestId('rpc-save'));
    expect(await screen.findByText(copy.errors.mismatch)).toBeOnTheScreen();
    expect(p.onSave).not.toHaveBeenCalled();
  });

  it('says it could not reach an address that fails', async () => {
    const p = props({ probe: () => Promise.reject(new Error('down')) });
    await render(<RpcAddressSheet {...p} />);
    await typeAddress('https://mine.example.org');
    await fireEvent.press(screen.getByTestId('rpc-save'));
    expect(await screen.findByText(copy.errors.unreachable)).toBeOnTheScreen();
  });

  it('shows a spinner on Save while it checks, then the words at 2 s and a retry at 10 s', async () => {
    jest.useFakeTimers();
    const p = props({ probe: () => new Promise<number>(() => undefined) });
    await render(<RpcAddressSheet {...p} />);
    await typeAddress('https://mine.example.org');
    await fireEvent.press(screen.getByTestId('rpc-save'));
    expect(screen.queryByText(copy.checking)).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText(copy.checking)).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(8000);
    });
    expect(screen.getByText(copy.stuck)).toBeOnTheScreen();
    expect(screen.getByText(copy.tryAgain)).toBeOnTheScreen();
  });

  it('cannot check an address while offline, and says why', async () => {
    const p = props({ offline: true });
    await render(<RpcAddressSheet {...p} />);
    await typeAddress('https://mine.example.org');
    expect(screen.getByTestId('rpc-save')).toBeDisabled();
    expect(screen.getByText(copy.offline)).toBeOnTheScreen();
  });

  it('shows the stored address and resets it to the default', async () => {
    const p = props({ current: 'https://mine.example.org' });
    await render(<RpcAddressSheet {...p} />);
    expect(screen.getByLabelText(copy.label)).toHaveDisplayValue('https://mine.example.org');
    await fireEvent.press(screen.getByTestId('rpc-reset'));
    expect(p.onReset).toHaveBeenCalled();
  });
});

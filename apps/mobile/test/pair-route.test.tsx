import { render, screen } from '@testing-library/react-native';

import { cooldownHandoff } from '../src/pairing/handoff';
import PairRoute from '../app/pair';

let mockParams: { role?: string; hours?: string } = {};
const mockScreen = jest.fn();

jest.mock('expo-router', () => {
  const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    useLocalSearchParams: () => mockParams,
    useRouter: () => ({ back: jest.fn(), canGoBack: () => true }),
    usePathname: () => '/pair',
    Redirect: ({ href }: { href: string }) => <Label>{`redirect:${href}`}</Label>,
    Stack: {
      Screen: (props: unknown) => {
        mockScreen(props);
        return null;
      },
    },
  };
});
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));
jest.mock('../src/wallet/context', () => ({
  useWallet: () => ({ platform: { readText: jest.fn() } }),
}));
jest.mock('../src/vaultbook/pair/PairingScreen', () => ({
  PairingScreen: (props: { kind: string; hours?: number }) => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Label>{`pairing:${props.kind}:${String(props.hours)}`}</Label>;
  },
}));

describe('pair route', () => {
  beforeEach(() => {
    cooldownHandoff.clear();
    mockParams = {};
    mockScreen.mockClear();
  });

  it('does not start an owner pairing from a link that names the waiting time', async () => {
    mockParams = { role: 'main', hours: '24' };
    await render(<PairRoute />);
    expect(screen.getByText('redirect:/vault')).toBeTruthy();
    expect(screen.queryByText(/^pairing:/)).toBeNull();
  });

  it('uses the choice made on the vault screen, never the link parameter', async () => {
    cooldownHandoff.put(48);
    mockParams = { role: 'main', hours: '24' };
    await render(<PairRoute />);
    expect(screen.getByText('pairing:owner:48')).toBeTruthy();
  });

  it('lets a guardian pair without a waiting time of its own', async () => {
    mockParams = { role: 'guardian', hours: '24' };
    await render(<PairRoute />);
    expect(screen.getByText('pairing:guardian:undefined')).toBeTruthy();
  });

  it('turns the iOS swipe back off while pairing', async () => {
    mockParams = { role: 'guardian' };
    await render(<PairRoute />);
    expect(mockScreen).toHaveBeenCalledWith({ options: { gestureEnabled: false } });
  });

  it('forgets the choice when the screen closes', async () => {
    cooldownHandoff.put(24);
    mockParams = { role: 'main' };
    const view = await render(<PairRoute />);
    await view.unmount();
    expect(cooldownHandoff.peek()).toBeNull();
  });
});

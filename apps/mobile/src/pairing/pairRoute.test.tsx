import { render, screen } from '@testing-library/react-native';

import { cooldownHandoff } from './handoff';
import type { PairingScreenProps } from './PairingScreen';
import PairRoute from '../../app/pair';

let mockParams: { role?: string; hours?: string } = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: jest.fn() }),
  Redirect: ({ href }: { href: string }) => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Label>{`redirect:${href}`}</Label>;
  },
}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));
jest.mock('../screens/AccountGate', () => ({
  AccountGate: ({
    children,
  }: {
    children: (account: { signer: { kind: 'derived'; index: number } }) => React.ReactNode;
  }) => children({ signer: { kind: 'derived', index: 0 } }),
}));
jest.mock('../wallet/context', () => ({
  useWallet: () => ({ pairedGuardian: { set: jest.fn() } }),
}));
jest.mock('./PairingScreen', () => ({
  PairingScreen: (props: PairingScreenProps) => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Label>{`pairing:${props.role}:${String(props.hours)}`}</Label>;
  },
}));

describe('pair route', () => {
  beforeEach(() => {
    cooldownHandoff.clear();
    mockParams = {};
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
    expect(screen.getByText('pairing:main:48')).toBeTruthy();
  });

  it('lets a guardian pair without a waiting time of its own', async () => {
    mockParams = { role: 'guardian', hours: '24' };
    await render(<PairRoute />);
    expect(screen.getByText(/^pairing:guardian:/)).toBeTruthy();
  });

  it('forgets the choice when the screen closes', async () => {
    cooldownHandoff.put(24);
    mockParams = { role: 'main' };
    const view = await render(<PairRoute />);
    await view.unmount();
    expect(cooldownHandoff.peek()).toBeNull();
  });
});

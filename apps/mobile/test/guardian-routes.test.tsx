import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { WalletProvider } from '../src/wallet/context';
import { fakeVault } from './fakes/vault';
import { testServices } from './fakes/services';

interface TabBarProps {
  state: { routes: { key: string; name: string }[]; index: number };
  descriptors: Record<string, { options: { title?: string } }>;
  navigateToTab: (key: string) => void;
}

jest.mock('expo-router', () => {
  const Tabs = Object.assign(
    ({ tabBar }: { tabBar: (props: TabBarProps) => ReactNode }) =>
      tabBar({
        state: { routes: [{ key: 'home', name: 'index' }], index: 0 },
        descriptors: { home: { options: { title: 'Home' } } },
        navigateToTab: () => undefined,
      }),
    { Screen: () => null },
  );
  return { Tabs, useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }) };
});

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/guardian/GuardianScreen', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { GuardianScreen: () => <Text>guardian home</Text> };
});
jest.mock('../src/screens/HomeScreen', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { HomeScreen: () => <Text>wallet home</Text> };
});

import HomeRoute from '../app/(tabs)/index';
import TabsLayout from '../app/(tabs)/_layout.android';

function inMode(mode: 'wallet' | 'guardian', children: ReactNode) {
  return (
    <WalletProvider services={testServices({ vault: fakeVault({ mode }) })}>
      {children}
    </WalletProvider>
  );
}

describe('home route', () => {
  it('shows the guardian home on a guardian phone and no wallet', async () => {
    await render(inMode('guardian', <HomeRoute />));
    expect(await screen.findByText('guardian home')).toBeOnTheScreen();
    expect(screen.queryByText('wallet home')).toBeNull();
  });

  it('shows the wallet home on a wallet phone and no guardian screen', async () => {
    await render(inMode('wallet', <HomeRoute />));
    expect(await screen.findByText('wallet home')).toBeOnTheScreen();
    expect(screen.queryByText('guardian home')).toBeNull();
  });
});

describe('tab layout', () => {
  it('hides the tab bar on a guardian phone, which has one screen', async () => {
    await render(inMode('guardian', <TabsLayout />));
    expect(screen.queryByTestId('tab-home')).toBeNull();
    expect(screen.queryByText('Home')).toBeNull();
  });

  it('shows the tab bar on a wallet phone', async () => {
    await render(inMode('wallet', <TabsLayout />));
    expect(screen.getByText('Home')).toBeOnTheScreen();
  });
});

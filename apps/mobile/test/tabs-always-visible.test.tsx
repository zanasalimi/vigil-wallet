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
        state: {
          routes: [
            { key: 'home', name: 'index' },
            { key: 'vault', name: 'vault' },
          ],
          index: 0,
        },
        descriptors: {
          home: { options: { title: 'Home' } },
          vault: { options: { title: 'Vault' } },
        },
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

import TabsLayout from '../app/(tabs)/_layout.android';

describe('tab layout', () => {
  it.each(['wallet', 'guardian'] as const)(
    'shows Home and Vault on an install that was once %s-only',
    async (mode) => {
      await render(
        <WalletProvider services={testServices({ vault: fakeVault({ mode }) })}>
          <TabsLayout />
        </WalletProvider>,
      );
      expect(screen.getByText('Home')).toBeOnTheScreen();
      expect(screen.getByText('Vault')).toBeOnTheScreen();
    },
  );
});

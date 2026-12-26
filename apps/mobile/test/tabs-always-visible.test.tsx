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

import { AppTabs as TabsLayout } from '../src/shell/AppTabs';

describe('tab layout', () => {
  it('shows Home and Vault whatever the wallet holds', async () => {
    await render(
      <WalletProvider services={testServices({ vault: fakeVault() })}>
        <TabsLayout />
      </WalletProvider>,
    );
    expect(screen.getByRole('tab', { name: /^Home/ })).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: /^Vault/ })).toBeOnTheScreen();
  });
});

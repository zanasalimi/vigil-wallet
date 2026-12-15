import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { WalletProvider } from '../src/wallet/context';
import { fakeVault } from './fakes/vault';
import { testServices } from './fakes/services';

interface TabsProps {
  hidden?: boolean;
  children: ReactNode;
}
interface TriggerProps {
  name: string;
  testID?: string;
  children: ReactNode;
}

jest.mock('expo-router/native-tabs', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Trigger = Object.assign(
    ({ name, testID, children }: TriggerProps) => <View testID={testID ?? name}>{children}</View>,
    {
      Icon: () => null,
      Label: ({ children }: { children: string }) => <Text>{children}</Text>,
    },
  );
  const NativeTabs = Object.assign(
    ({ hidden, children }: TabsProps) => (
      <View testID="native-tabs" accessibilityState={{ disabled: hidden === true }}>
        {children}
      </View>
    ),
    { Trigger },
  );
  return { NativeTabs };
});

import TabsLayout from '../app/(tabs)/_layout.ios';

function tabs() {
  return (
    <WalletProvider services={testServices({ vault: fakeVault() })}>
      <TabsLayout />
    </WalletProvider>
  );
}

describe('iOS tab layout', () => {
  it('lists the four tabs the end-to-end flows address', async () => {
    await render(tabs());
    for (const id of ['tab-home', 'tab-approvals', 'tab-vault', 'tab-settings']) {
      expect(screen.getByTestId(id)).toBeOnTheScreen();
    }
    expect(screen.getByText('Home')).toBeOnTheScreen();
  });

  it('never hides the system bar', async () => {
    await render(tabs());
    expect(screen.getByTestId('native-tabs')).toHaveProp('accessibilityState', {
      disabled: false,
    });
  });
});

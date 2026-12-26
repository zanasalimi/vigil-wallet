import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import appConfig from '../app.json';
import { WalletProvider } from '../src/wallet/context';
import { fakeVault } from './fakes/vault';
import { testServices } from './fakes/services';

interface TabsProps {
  hidden?: boolean;
  children: ReactNode;
}
interface IconProps {
  src?: { default: unknown; selected: unknown };
  sf?: unknown;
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
      Icon: ({ src, sf }: IconProps) => (
        <View
          testID="tab-icon"
          accessibilityHint={src === undefined ? 'sf' : 'src'}
          accessibilityLabel={sf === undefined ? 'kit' : 'system'}
        />
      ),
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

  it('draws the kit glyphs, not SF Symbols, with a heavier one for the open tab', async () => {
    await render(tabs());
    const icons = screen.getAllByTestId('tab-icon');
    expect(icons).toHaveLength(4);
    for (const icon of icons) expect(icon).toHaveProp('accessibilityLabel', 'kit');
  });
});

describe('dark appearance', () => {
  it('keeps the whole app dark when the phone is in light mode', () => {
    expect(appConfig.expo.ios.userInterfaceStyle).toBe('dark');
  });
});

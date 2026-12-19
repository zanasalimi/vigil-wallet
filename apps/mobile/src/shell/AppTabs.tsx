import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

import { Icon } from '../components/Icon';
import { navIconSize } from '../components/metrics';
import { TabBar } from './TabBar';
import { TabBarIos } from './TabBarIos';
import { theme } from '../theme';
import { useGuardWaiting } from '../vaultbook/useGuardWaiting';

// iOS closed tabs are white at 62% over the frosted bar; Material's are the secondary grey.
const tint = (focused: boolean) =>
  focused
    ? theme.color.text.primary
    : Platform.OS === 'ios'
      ? theme.color.text['tab-inactive']
      : theme.color.text.secondary;

const Bar = Platform.OS === 'ios' ? TabBarIos : TabBar;

/** The kit draws navigation icons at 2 and the open one a quarter heavier. */
const iconStroke = (focused: boolean) => (focused ? 2.25 : 2);

export function AppTabs() {
  const waiting = useGuardWaiting();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.color.background.canvas },
      }}
      tabBar={({ state, descriptors, navigateToTab }) => (
        <Bar
          items={state.routes.map((route, position) => {
            const options = descriptors[route.key]?.options;
            const focused = state.index === position;
            return {
              key: route.key,
              label: options?.title ?? route.name,
              ...(options?.tabBarButtonTestID === undefined
                ? {}
                : { testID: options.tabBarButtonTestID }),
              focused,
              ...(route.name === 'vault' && waiting > 0 ? { badge: waiting } : {}),
              icon: options?.tabBarIcon?.({
                focused,
                color: tint(focused),
                size: navIconSize,
              }),
            };
          })}
          onSelect={navigateToTab}
        />
      )}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarButtonTestID: 'tab-home',
          tabBarIcon: ({ focused }) => (
            <Icon
              name="home"
              size={navIconSize}
              color={tint(focused)}
              strokeWidth={iconStroke(focused)}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Approvals',
          tabBarButtonTestID: 'tab-approvals',
          tabBarIcon: ({ focused }) => (
            <Icon
              name="approvals"
              size={navIconSize}
              color={tint(focused)}
              strokeWidth={iconStroke(focused)}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="vault"
        options={{
          title: 'Vault',
          tabBarButtonTestID: 'tab-vault',
          tabBarIcon: ({ focused }) => (
            <Icon
              name="vault"
              size={navIconSize}
              color={tint(focused)}
              strokeWidth={iconStroke(focused)}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarButtonTestID: 'tab-settings',
          tabBarIcon: ({ focused }) => (
            <Icon
              name="settings"
              size={navIconSize}
              color={tint(focused)}
              strokeWidth={iconStroke(focused)}
            />
          ),
        }}
      />
    </Tabs>
  );
}

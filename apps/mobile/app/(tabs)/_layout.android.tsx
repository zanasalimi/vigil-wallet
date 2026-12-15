import { Tabs } from 'expo-router';

import { Icon } from '../../src/components/Icon';
import { FloatingTabBar } from '../../src/shell/FloatingTabBar';
import { theme } from '../../src/theme';
import { useGuardWaiting } from '../../src/vaultbook/useGuardWaiting';

const tint = (focused: boolean) => (focused ? theme.color.text.primary : theme.color.text.tertiary);

export default function TabsLayout() {
  const waiting = useGuardWaiting();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.color.background.canvas },
      }}
      tabBar={({ state, descriptors, navigateToTab }) => (
        <FloatingTabBar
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
                size: theme.size['icon-lg'],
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
            <Icon name="home" size={theme.size['icon-lg']} color={tint(focused)} />
          ),
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Approvals',
          tabBarButtonTestID: 'tab-approvals',
          tabBarIcon: ({ focused }) => (
            <Icon name="approvals" size={theme.size['icon-lg']} color={tint(focused)} />
          ),
        }}
      />
      <Tabs.Screen
        name="vault"
        options={{
          title: 'Vault',
          tabBarButtonTestID: 'tab-vault',
          tabBarIcon: ({ focused }) => (
            <Icon name="vault" size={theme.size['icon-lg']} color={tint(focused)} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarButtonTestID: 'tab-settings',
          tabBarIcon: ({ focused }) => (
            <Icon name="settings" size={theme.size['icon-lg']} color={tint(focused)} />
          ),
        }}
      />
    </Tabs>
  );
}

import { Tabs } from 'expo-router';

import { Icon } from '../../src/components/Icon';
import { theme } from '../../src/theme';

const tint = (focused: boolean) => (focused ? theme.color.text.primary : theme.color.text.tertiary);

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.color.text.primary,
        tabBarInactiveTintColor: theme.color.text.tertiary,
        tabBarStyle: {
          backgroundColor: theme.color.background.canvas,
          borderTopColor: theme.color.border.hairline,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarButtonTestID: 'tab-home',
          tabBarIcon: ({ focused }) => <Icon name="home" color={tint(focused)} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarButtonTestID: 'tab-settings',
          tabBarIcon: ({ focused }) => <Icon name="settings" color={tint(focused)} />,
        }}
      />
    </Tabs>
  );
}

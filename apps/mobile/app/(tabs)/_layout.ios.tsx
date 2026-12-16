import { NativeTabs } from 'expo-router/native-tabs';

import { SheetBehind } from '../../src/components/SheetBehind';
import { theme } from '../../src/theme';
import { useGuardWaiting } from '../../src/vaultbook/useGuardWaiting';

// The system draws this bar: Liquid Glass on iOS 26 and later, the standard blur below. Only the
// tint is ours, so the bar keeps the platform's own touch, scroll-edge and accessibility behaviour.
export default function TabsLayout() {
  const waiting = useGuardWaiting();
  return (
    <SheetBehind>
      <NativeTabs tintColor={theme.color.text.primary}>
        <NativeTabs.Trigger name="index" testID="tab-home">
          <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="approvals" testID="tab-approvals">
          <NativeTabs.Trigger.Icon
            sf={{ default: 'checkmark.shield', selected: 'checkmark.shield.fill' }}
          />
          <NativeTabs.Trigger.Label>Approvals</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="vault" testID="tab-vault">
          <NativeTabs.Trigger.Icon sf={{ default: 'lock', selected: 'lock.fill' }} />
          <NativeTabs.Trigger.Label>Vault</NativeTabs.Trigger.Label>
          {waiting > 0 ? (
            <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge>
          ) : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings" testID="tab-settings">
          <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
          <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </SheetBehind>
  );
}

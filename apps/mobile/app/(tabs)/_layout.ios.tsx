import { NativeTabs } from 'expo-router/native-tabs';

import homeIcon from '../../assets/tabs/home.png';
import homeIconSelected from '../../assets/tabs/home-selected.png';
import approvalsIcon from '../../assets/tabs/approvals.png';
import approvalsIconSelected from '../../assets/tabs/approvals-selected.png';
import vaultIcon from '../../assets/tabs/vault.png';
import vaultIconSelected from '../../assets/tabs/vault-selected.png';
import settingsIcon from '../../assets/tabs/settings.png';
import settingsIconSelected from '../../assets/tabs/settings-selected.png';

import { SheetBehind } from '../../src/components/SheetBehind';
import { theme } from '../../src/theme';
import { useGuardWaiting } from '../../src/vaultbook/useGuardWaiting';

const icons = {
  home: { default: homeIcon, selected: homeIconSelected },
  approvals: { default: approvalsIcon, selected: approvalsIconSelected },
  vault: { default: vaultIcon, selected: vaultIconSelected },
  settings: { default: settingsIcon, selected: settingsIconSelected },
};

// The system draws this bar: Liquid Glass on iOS 26 and later, the standard blur below. The icons
// are the kit's, the same glyphs Android draws, and the tint is ours; the open tab's glyph is a
// quarter heavier, as in the kit. The bar keeps the platform's own touch, scroll-edge and
// accessibility behaviour. The app is dark only, so the system draws it dark even in light mode.
export default function TabsLayout() {
  const waiting = useGuardWaiting();
  return (
    <SheetBehind>
      <NativeTabs
        tintColor={theme.color.text.primary}
        iconColor={{
          default: theme.color.text['tab-inactive'],
          selected: theme.color.text.primary,
        }}
        labelStyle={{
          default: { color: theme.color.text['tab-inactive'] },
          selected: { color: theme.color.text.primary },
        }}
      >
        <NativeTabs.Trigger name="index" testID="tab-home">
          <NativeTabs.Trigger.Icon src={icons.home} renderingMode="template" />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="approvals" testID="tab-approvals">
          <NativeTabs.Trigger.Icon src={icons.approvals} renderingMode="template" />
          <NativeTabs.Trigger.Label>Approvals</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="vault" testID="tab-vault">
          <NativeTabs.Trigger.Icon src={icons.vault} renderingMode="template" />
          <NativeTabs.Trigger.Label>Vault</NativeTabs.Trigger.Label>
          {waiting > 0 ? (
            <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge>
          ) : null}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings" testID="tab-settings">
          <NativeTabs.Trigger.Icon src={icons.settings} renderingMode="template" />
          <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </SheetBehind>
  );
}

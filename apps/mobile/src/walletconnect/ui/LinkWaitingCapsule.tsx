import { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Announce } from '../../components/Announce';
import { AppText } from '../../components/AppText';
import { Icon } from '../../components/Icon';
import { theme } from '../../theme';
import { linkWaitingCopy } from '../copy';
import type { LinkInbox } from '../links';

/**
 * Shown above the lock screen while a link from an app waits for the unlock, so opening it is
 * never silent. The link carries no name Vigil can vouch for, so the line does not give one.
 */
export function LinkWaitingCapsule({ inbox }: { inbox: LinkInbox }) {
  const insets = useSafeAreaInsets();
  const waiting = useSyncExternalStore(
    (listener) => inbox.subscribe(listener),
    () => inbox.pending(),
    () => inbox.pending(),
  );
  if (!waiting) return null;
  return (
    <View
      pointerEvents="none"
      style={[styles.holder, { top: insets.top + theme.space['2'] }]}
      testID="link-waiting"
    >
      <View style={styles.capsule} accessible accessibilityRole="text">
        <Icon name="link" size={theme.size['icon-sm']} color={theme.color.text.primary} />
        <AppText variant="footnote" weight="600">
          {linkWaitingCopy}
        </AppText>
      </View>
      <Announce message={linkWaitingCopy} />
    </View>
  );
}

const styles = StyleSheet.create({
  holder: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
  capsule: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['touch-min-ios'] - theme.space['1'],
    paddingHorizontal: theme.space['3.5'],
  },
});

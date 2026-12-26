import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { AppText } from '../../components/AppText';
import { haptic } from '../../components/haptics';
import { Icon, type IconName } from '../../components/Icon';
import { usePressPhysics } from '../../components/motion';
import { Sheet } from '../../components/Sheet';
import { vaultTabCopy } from '../../copy/vaults';
import { theme } from '../../theme';

const text = vaultTabCopy;

/** The sheet finishes leaving before the next screen opens, as the kit times it. */
export const navigateAfterSheetMs = 280;

export interface AddVaultSheetProps {
  visible: boolean;
  onDismiss: () => void;
  onCreate: () => void;
  onAddExisting: () => void;
}

/** The two ways to get a vault on this phone: make one, or bring one this wallet already has keys for. */
export function AddVaultSheet({ visible, onDismiss, onCreate, onAddExisting }: AddVaultSheetProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const pick = (next: () => void) => () => {
    onDismiss();
    timer.current = setTimeout(next, navigateAfterSheetMs);
  };
  return (
    <Sheet
      visible={visible}
      title={text.addSheet.title}
      onDismiss={onDismiss}
      testID="vault-add-sheet"
    >
      <View style={styles.rows}>
        <AddRow
          icon="plus"
          label={text.addSheet.create}
          onPress={pick(onCreate)}
          testID="vault-add-create"
        />
        <AddRow
          icon="vault"
          label={text.addExisting}
          onPress={pick(onAddExisting)}
          testID="vault-add-existing"
        />
      </View>
    </Sheet>
  );
}

function AddRow({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  const physics = usePressPhysics({ soft: true });
  return (
    <Animated.View style={physics.style} onLayout={physics.onLayout}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        onPress={() => {
          haptic('selection');
          onPress();
        }}
        style={styles.row}
      >
        <View style={styles.tile}>
          <Icon name={icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
        </View>
        <AppText variant="body" weight="600" style={styles.label}>
          {label}
        </AppText>
        <Icon name="chevR" size={theme.size['icon-sm']} color={theme.color.text.primary} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: theme.space['2.5'] },
  row: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.hero,
    flexDirection: 'row',
    gap: theme.space['3.5'],
    // 44 for the tile plus 18 above and below, the kit's 80.
    minHeight: theme.size['touch-min-ios'] + theme.space['4.5'] * 2,
    padding: theme.space['4.5'],
  },
  tile: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.sm,
    height: theme.size['touch-min-ios'],
    justifyContent: 'center',
    width: theme.size['touch-min-ios'],
  },
  label: { flex: 1 },
});

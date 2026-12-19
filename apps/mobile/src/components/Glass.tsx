import { BlurView } from 'expo-blur';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { hitSlopFor, iconButtonSize } from './metrics';
import { usePressPhysics } from './motion';

// The kit blurs what is behind by 20 points; expo-blur's scale runs to 100 and 40 matches it by eye.
const blurIntensity = 40;

/** The frosted plate behind a control that floats over the camera. */
function Plate() {
  return (
    <>
      <BlurView
        intensity={blurIntensity}
        tint="dark"
        // Without this Android only tints, which would leave the plate flat over a busy preview.
        blurMethod="dimezisBlurView"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={[StyleSheet.absoluteFill, styles.fill]} pointerEvents="none" />
    </>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface GlassButtonProps {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** Shares the row equally with its neighbours instead of hugging its label. */
  fill?: boolean;
  disabled?: boolean;
  testID?: string;
}

/** A medium pill over the camera, the kit's `glass` button. */
export function GlassButton({
  label,
  onPress,
  icon,
  fill = false,
  disabled = false,
  testID = 'glass-button',
}: GlassButtonProps) {
  const physics = usePressPhysics();
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme.size['button-md'])}
      onPress={onPress}
      onLayout={physics.onLayout}
      onPressIn={physics.pressIn}
      onPressOut={physics.pressOut}
      style={[
        styles.button,
        fill ? styles.grow : null,
        disabled ? styles.disabled : null,
        physics.style,
      ]}
    >
      <Plate />
      {icon === undefined ? null : (
        <Icon name={icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
      )}
      <AppText variant="body" weight="600" style={styles.label}>
        {label}
      </AppText>
    </AnimatedPressable>
  );
}

export interface GlassIconButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** A toggle that is on, such as the torch: the plate turns white and the icon black. */
  selected?: boolean;
  testID?: string;
}

/** A round control over the camera, the kit's `ib glass`. */
export function GlassIconButton({
  icon,
  label,
  onPress,
  selected,
  testID = 'glass-icon-button',
}: GlassIconButtonProps) {
  const physics = usePressPhysics();
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(selected === undefined ? {} : { accessibilityState: { selected } })}
      hitSlop={hitSlopFor(iconButtonSize)}
      onPress={onPress}
      onLayout={physics.onLayout}
      onPressIn={physics.pressIn}
      onPressOut={physics.pressOut}
      style={[
        styles.round,
        selected === true ? { backgroundColor: theme.color.text.primary } : null,
        physics.style,
      ]}
    >
      {selected === true ? null : <Plate />}
      <Icon
        name={icon}
        size={theme.size['icon-md']}
        color={selected === true ? theme.color.text.inverse : theme.color.text.primary}
      />
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  fill: { backgroundColor: theme.color.background.glass },
  grow: { flex: 1 },
  button: {
    minHeight: theme.size['button-md'],
    borderRadius: theme.size['button-md'] / 2,
    paddingHorizontal: theme.space['4'],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space['2'],
    overflow: 'hidden',
  },
  disabled: { opacity: theme.opacity.disabled },
  label: { color: theme.color.text.primary },
  round: {
    width: iconButtonSize,
    height: iconButtonSize,
    borderRadius: iconButtonSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});

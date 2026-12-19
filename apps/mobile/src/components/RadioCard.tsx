import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon, type IconName } from './Icon';
import { minTouchTarget } from './metrics';

export const radioCardStates = ['default', 'disabled'] as const;
export type RadioCardState = (typeof radioCardStates)[number];

/**
 * `option` is the kit's outlined choice card with the radio at the end, `compact` the same with
 * tighter padding for short lists, and `choice` the filled card with the radio first.
 */
export const radioCardVariants = ['option', 'compact', 'choice'] as const;
export type RadioCardVariant = (typeof radioCardVariants)[number];

export interface RadioCardProps {
  title: string;
  subtitle?: string;
  /** Right-aligned detail such as the exact cost. */
  value?: string;
  /** A short green label beside the title, such as "Recommended". */
  tag?: string;
  icon?: IconName;
  /** A picture that leads the card, such as a wallet's identicon. It is decoration: the title is what is read. */
  leading?: ReactNode;
  variant?: RadioCardVariant;
  selected: boolean;
  onSelect: () => void;
  state?: RadioCardState;
  testID?: string;
}

/** A full-width choice that lifts to `surface-2` when selected. */
export function RadioCard({
  title,
  subtitle,
  value,
  tag,
  icon,
  leading,
  variant = 'option',
  selected,
  onSelect,
  state = 'default',
  testID = 'radio-card',
}: RadioCardProps) {
  const disabled = state === 'disabled';
  const radio = (
    <View
      testID={`${testID}-radio`}
      style={[
        styles.radio,
        { backgroundColor: selected ? theme.color.action.primary : 'transparent' },
      ]}
    >
      {selected ? <View testID={`${testID}-dot`} style={styles.dot} /> : null}
    </View>
  );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={[title, subtitle, tag, value]
        .filter((part) => part !== undefined)
        .join(', ')}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptic('selection');
        onSelect();
      }}
      style={[
        styles.card,
        variantStyles[variant],
        {
          backgroundColor: selected
            ? theme.color.background['surface-2']
            : theme.color.background['surface-1'],
          // Only the outlined cards ring the selection; the filled choice shows it by fill and radio.
          borderColor:
            selected && variant !== 'choice' ? theme.color.action.primary : 'transparent',
          opacity: disabled ? theme.opacity.disabled : 1,
        },
      ]}
    >
      {variant === 'choice' ? radio : null}
      {leading === undefined ? null : <View importantForAccessibility="no">{leading}</View>}
      {icon === undefined ? null : (
        <View testID={`${testID}-icon`} style={styles.icon}>
          <Icon name={icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
        </View>
      )}
      <View style={styles.text}>
        <View style={styles.heading}>
          <AppText variant="headline">{title}</AppText>
          {tag === undefined ? null : (
            <View style={styles.tag}>
              <AppText variant="tag" style={styles.tagText}>
                {tag}
              </AppText>
            </View>
          )}
        </View>
        {subtitle === undefined ? null : (
          <AppText variant="detail" color="secondary">
            {subtitle}
          </AppText>
        )}
      </View>
      {value === undefined ? null : (
        <AppText variant="callout" weight="600">
          {value}
        </AppText>
      )}
      {variant === 'choice' ? null : radio}
    </Pressable>
  );
}

const variantStyles = StyleSheet.create({
  option: {
    borderRadius: theme.radius.hero,
    gap: theme.space['3.5'],
    minHeight: Math.max(theme.size['row-min'], minTouchTarget()),
    padding: theme.space['4.5'],
  },
  compact: {
    borderRadius: theme.radius.hero,
    gap: theme.space['3.5'],
    minHeight: minTouchTarget(),
    paddingHorizontal: theme.space['4.5'],
    paddingVertical: theme.space['3.5'],
  },
  choice: {
    borderRadius: theme.radius.lg,
    gap: theme.space['3.5'],
    minHeight: minTouchTarget(),
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['3.5'],
  },
});

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    borderWidth: 1,
    flexDirection: 'row',
  },
  icon: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.sm,
    height: theme.size['touch-min-ios'],
    justifyContent: 'center',
    width: theme.size['touch-min-ios'],
  },
  text: { flex: 1, gap: theme.space['0.5'] },
  heading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  tag: {
    backgroundColor: theme.color.status['safe-bg'],
    borderRadius: theme.radius.full,
    height: theme.size.tag,
    justifyContent: 'center',
    paddingHorizontal: theme.space['2'],
  },
  tagText: { color: theme.color.status.safe },
  radio: {
    alignItems: 'center',
    borderColor: theme.color.border.control,
    borderRadius: theme.radius.full,
    borderWidth: 2,
    height: theme.size['icon-md'],
    justifyContent: 'center',
    width: theme.size['icon-md'],
  },
  dot: {
    backgroundColor: theme.color.action['on-primary'],
    borderRadius: theme.radius.full,
    height: theme.space['2.5'],
    width: theme.space['2.5'],
  },
});

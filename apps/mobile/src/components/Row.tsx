import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Switch,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Badge, type BadgeVariant } from './Badge';
import { haptic } from './haptics';
import { swipeArmFraction, swipeSlop } from './metrics';
import { settle } from './motion';
import { Skeleton } from './Skeleton';

export const rowVariants = [
  'token',
  'transaction',
  'approval',
  'contact',
  'setting',
  'navigation',
] as const;
export const rowStates = ['default', 'pressed', 'disabled', 'loading'] as const;

export type RowVariant = (typeof rowVariants)[number];
export type RowState = (typeof rowStates)[number];
export type RowValueTone = 'default' | 'positive' | 'negative' | 'danger';

export interface RowProps {
  variant: RowVariant;
  title: string;
  subtitle?: string;
  /** Avatar or icon. Decorative: the title carries the meaning. */
  leading?: ReactNode;
  /** Already formatted by the shared formatter; the row never formats amounts. */
  value?: string;
  subValue?: string;
  valueTone?: RowValueTone;
  /** A status label at the trailing edge, read out with the row. The words carry the meaning. */
  badge?: { label: string; variant: BadgeVariant };
  /** Trailing control of a setting row. */
  control?: 'chevron' | 'switch';
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onPress?: () => void;
  /** Approval rows only: swipe left past the threshold, or use the accessibility action. */
  onRevoke?: () => void;
  /** `card` for rows inside a grouped surface, where a press has to lift past the card itself. */
  surface?: 'canvas' | 'card';
  /** Forces a state for previews. A live press shows the pressed treatment on its own. */
  state?: RowState;
  /** For a row that opens or closes more rows below it; read out as expanded or collapsed. */
  expanded?: boolean;
  testID?: string;
}

/** True once a leftward drag has covered enough of the row to arm the revoke action. */
export function swipeArmed(translationX: number, width: number): boolean {
  return -translationX >= width * swipeArmFraction;
}

const toneColors: Readonly<Record<RowValueTone, string>> = {
  default: theme.color.text.primary,
  positive: theme.color.status.safe,
  negative: theme.color.text.primary,
  danger: theme.color.status.danger,
};

const revokeAction = [{ name: 'revoke', label: 'Revoke approval' }];

function label(parts: readonly (string | undefined)[]): string {
  return parts.filter((part): part is string => part !== undefined && part !== '').join(', ');
}

export function Row({
  variant,
  title,
  subtitle,
  leading,
  value,
  subValue,
  valueTone = 'default',
  badge,
  control,
  checked = false,
  onCheckedChange,
  onPress,
  onRevoke,
  state = 'default',
  expanded,
  surface = 'canvas',
  testID = 'row',
}: RowProps) {
  const [livePressed, setLivePressed] = useState(false);
  const [armed, setArmed] = useState(false);
  const width = useRef(0);
  const translateX = useSharedValue(0);
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.value }] }));
  const revokeStyle = useAnimatedStyle(() => ({ opacity: translateX.value < 0 ? 1 : 0 }));

  const loading = state === 'loading';
  const disabled = state === 'disabled';
  const asSwitch = variant === 'setting' && control === 'switch';
  const swipeable = variant === 'approval' && onRevoke !== undefined && !loading && !disabled;
  const pressable = !loading && (asSwitch ? onCheckedChange !== undefined : onPress !== undefined);
  const showChevron = variant === 'navigation' || (variant === 'setting' && control === 'chevron');
  const pressed = !loading && !disabled && (state === 'pressed' || livePressed);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dx < -swipeSlop && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
        onPanResponderMove: (_event, gesture) => {
          translateX.value = Math.min(0, gesture.dx);
          const next = swipeArmed(gesture.dx, width.current);
          setArmed((current) => {
            if (current !== next) haptic('selection');
            return next;
          });
        },
        onPanResponderRelease: (_event, gesture) => {
          const fire = swipeArmed(gesture.dx, width.current);
          translateX.value = settle(0, 'bouncy', false);
          setArmed(false);
          if (fire) {
            haptic('warning');
            onRevoke?.();
          }
        },
        onPanResponderTerminate: () => {
          translateX.value = settle(0, 'bouncy', false);
          setArmed(false);
        },
      }),
    [onRevoke, translateX],
  );

  function handleLayout(event: LayoutChangeEvent) {
    width.current = event.nativeEvent.layout.width;
  }

  function handlePress() {
    if (asSwitch) {
      haptic('selection');
      onCheckedChange?.(!checked);
      return;
    }
    onPress?.();
  }

  function handleAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'revoke') onRevoke?.();
  }

  const accessibleLabel = label([title, subtitle, value, subValue, badge?.label]);
  const rowStyle = [
    styles.row,
    {
      minHeight: theme.size['row-min'],
      backgroundColor: pressed
        ? theme.color.background[surface === 'card' ? 'surface-2' : 'surface-1']
        : 'transparent',
      opacity: disabled ? theme.opacity.disabled : 1,
    },
  ];

  const content = loading ? (
    <>
      <Skeleton
        width={theme.size['avatar-token']}
        height={theme.size['avatar-token']}
        radius="full"
      />
      <View style={styles.text}>
        <Skeleton width="45%" height={theme.space['4']} />
        <Skeleton width="30%" height={theme.space['3']} />
      </View>
      <Skeleton width={theme.space['12'] + theme.space['4']} height={theme.space['4']} />
    </>
  ) : (
    <>
      {leading === undefined ? null : (
        <View
          testID="row-leading"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {leading}
        </View>
      )}
      <View style={styles.text}>
        <AppText variant="body" weight="600">
          {title}
        </AppText>
        {subtitle === undefined ? null : (
          <AppText variant="subhead" color="secondary">
            {subtitle}
          </AppText>
        )}
      </View>
      {value === undefined ? null : (
        <View style={styles.value}>
          <AppText variant="body" weight="600" style={{ color: toneColors[valueTone] }}>
            {value}
          </AppText>
          {subValue === undefined ? null : (
            <AppText variant="subhead" color="secondary">
              {subValue}
            </AppText>
          )}
        </View>
      )}
      {badge === undefined ? null : (
        <Badge variant={badge.variant} label={badge.label} testID="row-badge" />
      )}
      {asSwitch ? (
        <Switch
          testID={`${testID}-switch`}
          value={checked}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          trackColor={{
            false: theme.color.border.control,
            true: theme.color.action.confirm,
          }}
          thumbColor={theme.color.text.primary}
          ios_backgroundColor={theme.color.border.control}
        />
      ) : null}
      {showChevron ? (
        <AppText
          testID="row-chevron"
          variant="title-3"
          color="secondary"
          importantForAccessibility="no"
          accessibilityElementsHidden
        >
          {'\u203a'}
        </AppText>
      ) : null}
    </>
  );

  const shared = {
    testID,
    style: rowStyle,
    accessibilityState: {
      disabled,
      busy: loading,
      checked: asSwitch ? checked : undefined,
      expanded,
    },
  };

  const body = pressable ? (
    <Pressable
      {...shared}
      disabled={disabled}
      accessibilityRole={asSwitch ? 'switch' : 'button'}
      accessibilityLabel={accessibleLabel}
      accessibilityActions={swipeable ? revokeAction : undefined}
      onAccessibilityAction={swipeable ? handleAction : undefined}
      onPress={handlePress}
      onPressIn={() => {
        setLivePressed(true);
      }}
      onPressOut={() => {
        setLivePressed(false);
      }}
    >
      {content}
    </Pressable>
  ) : (
    <View
      {...shared}
      accessible={!loading}
      accessibilityLabel={loading ? 'Loading' : accessibleLabel}
      accessibilityActions={swipeable ? revokeAction : undefined}
      onAccessibilityAction={swipeable ? handleAction : undefined}
    >
      {content}
    </View>
  );

  if (!swipeable) return body;

  return (
    <View style={styles.swipe} onLayout={handleLayout}>
      <Animated.View
        testID="row-revoke-layer"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={[
          styles.revoke,
          {
            backgroundColor: armed ? theme.color.status.danger : theme.color.status['danger-bg'],
          },
          revokeStyle,
        ]}
      >
        <AppText
          variant="subhead"
          weight="600"
          style={{
            color: armed ? theme.color.action['on-destructive'] : theme.color.status.danger,
          }}
        >
          {armed ? 'Release to revoke' : 'Revoke'}
        </AppText>
      </Animated.View>
      <Animated.View style={slideStyle} {...pan.panHandlers}>
        {body}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['2.5'],
    borderRadius: theme.radius.md,
  },
  text: { flex: 1, minWidth: 0, gap: theme.space['0.5'] },
  value: { alignItems: 'flex-end', gap: theme.space['0.5'] },
  swipe: { alignSelf: 'stretch', borderRadius: theme.radius.md, overflow: 'hidden' },
  revoke: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: theme.space['4'],
  },
});

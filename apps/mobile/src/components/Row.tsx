import { useState, type ReactNode } from 'react';
import {
  PixelRatio,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { componentCopy } from '../copy/components';
import { swipeOffset } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';
import { spring, theme } from '../theme';
import { AppText } from './AppText';
import { Badge, type BadgeVariant } from './Badge';
import { haptic } from './haptics';
import { Icon } from './Icon';
import {
  rowBleed,
  rowDenseHeight,
  rowPlateHeight,
  rowContactHeight,
  rowSettingHeight,
  rowSettingLines,
  rowTallHeight,
  swipeArmFraction,
  tokenLogoSize,
} from './metrics';
import { usePressPhysics } from './motion';
import { Skeleton } from './Skeleton';
import { Switch } from './Switch';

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
export type RowValueTone = 'default' | 'positive' | 'warning' | 'negative' | 'danger';

export interface RowProps {
  variant: RowVariant;
  title: string;
  subtitle?: string;
  /** Avatar or icon. Decorative: the title carries the meaning. */
  leading?: ReactNode;
  /** Already formatted by the shared formatter; the row never formats amounts. */
  value?: string;
  subValue?: string;
  /**
   * Other values this row may show later. The longest one is laid out invisibly beside the value,
   * so the label column keeps its width and its lines when the value changes.
   */
  valueReserve?: readonly string[];
  valueTone?: RowValueTone;
  /** Tints the line under the value, for a change that went up or down. The sign still says which. */
  subValueTone?: 'default' | 'positive' | 'danger';
  /** Spoken after the title but not drawn, for what the picture carries, such as the network. */
  spokenContext?: string;
  /** A status label at the trailing edge, read out with the row. The words carry the meaning. */
  badge?: { label: string; variant: BadgeVariant };
  /** Trailing control of a setting row. */
  control?: 'chevron' | 'switch';
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  onPress?: () => void;
  /** A press-and-hold shortcut. It needs `longPressLabel` too, so a screen reader reaches it as an action. */
  onLongPress?: () => void;
  longPressLabel?: string;
  /** Approval rows only: swipe left past the threshold, or use the accessibility action. */
  onRevoke?: () => void;
  /** `card` for rows inside a grouped surface, where a press has to lift past the card itself. */
  surface?: 'canvas' | 'card';
  /** Reads the title and the leading icon in the danger colour, for a row that destroys something. */
  destructive?: boolean;
  /** A contact row in edit mode: a pencil in place of the chevron says a tap changes the contact. */
  editable?: boolean;
  /** The row sits on its own card, as the kit's approval rows do, and the whole card swipes. */
  plate?: boolean;
  /** A 60 point row for a short list inside a card, where 68 would look loose. */
  dense?: boolean;
  /** Keeps the value beside the title as the kit's review card does, until text is scaled up a lot. */
  oneLine?: boolean;
  /**
   * Keeps the note to one line beside a long value by shrinking it a little, as the kit's settings
   * row does. Large text wraps the value under the title instead, and then the note wraps freely.
   */
  fitSubtitle?: boolean;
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
  warning: theme.color.status.warning,
  negative: theme.color.text.primary,
  danger: theme.color.status.danger,
};

const subTones = {
  positive: theme.color.status.safe,
  danger: theme.color.status.danger,
} as const;

const revokeAction = [{ name: 'revoke', label: 'Revoke approval' }];

// A flick this fast arms the row even before it reaches the line, and a row pulled less than this
// far is not flicked at all.
const flickSpeed = -900;
const flickMinimum = 60;
// Share of the row's width the swipe can travel at most; the kit's 240 dp on a 390 dp row.
const limitShare = 0.6;
// The icon starts small and grows with the pull, and wiggles once when the row arms.
const iconFrom = 0.55;
const wiggle = 16;

const noop = () => undefined;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function longest(values: readonly string[]): string | undefined {
  return values.reduce<string | undefined>(
    (best, value) => (best === undefined || value.length > best.length ? value : best),
    undefined,
  );
}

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
  valueReserve = [],
  valueTone = 'default',
  subValueTone = 'default',
  spokenContext,
  badge,
  control,
  editable = false,
  checked = false,
  onCheckedChange,
  onPress,
  onLongPress,
  longPressLabel,
  onRevoke,
  state = 'default',
  expanded,
  surface = 'canvas',
  dense = false,
  oneLine = false,
  fitSubtitle = false,
  destructive = false,
  plate = false,
  testID = 'row',
}: RowProps) {
  const [livePressed, setLivePressed] = useState(false);
  const [armed, setArmed] = useState(false);
  const physics = usePressPhysics({ soft: true });
  const grouped = surface === 'card';
  const width = useSharedValue(0);
  const translateX = useSharedValue(0);
  const start = useSharedValue(0);
  const isArmed = useSharedValue(false);
  const rowHeight = useSharedValue(0);
  const collapse = useSharedValue(1);
  const wobble = useSharedValue(0);
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.value }] }));
  const revokeStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, -translateX.value / (width.value * swipeArmFraction)));
    return { opacity: Math.min(1, progress * 1.5) };
  });
  const iconStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, -translateX.value / (width.value * swipeArmFraction)));
    return {
      transform: [
        { scale: iconFrom + (1 - iconFrom) * progress },
        { rotate: `${String(wobble.value)}deg` },
      ],
    };
  });
  const collapseStyle = useAnimatedStyle(() =>
    collapse.value < 1 ? { height: rowHeight.value * collapse.value, opacity: collapse.value } : {},
  );

  const loading = state === 'loading';
  const disabled = state === 'disabled';
  const asSwitch = variant === 'setting' && control === 'switch';
  const swipeable = variant === 'approval' && onRevoke !== undefined && !loading && !disabled;
  const pressable = !loading && (asSwitch ? onCheckedChange !== undefined : onPress !== undefined);
  const showChevron =
    variant === 'navigation' ||
    (variant === 'setting' && control === 'chevron') ||
    (variant === 'contact' && onPress !== undefined);
  const pressed = !loading && !disabled && (state === 'pressed' || livePressed);

  function setArmedFromUi(next: boolean) {
    setArmed(next);
    haptic(next ? 'swipe-armed' : 'swipe-disarmed');
  }

  function revoked() {
    haptic('success');
    onRevoke?.();
  }

  const pan = usePanGesture({
    enabled: swipeable,
    activeOffsetX: [-8, 8],
    failOffsetY: [-12, 12],
    onActivate: () => {
      'worklet';
      start.value = translateX.value;
    },
    onUpdate: (event) => {
      'worklet';
      translateX.value = swipeOffset(start.value + event.translationX, width.value * limitShare);
      const next = -translateX.value >= width.value * swipeArmFraction;
      if (next !== isArmed.value) {
        isArmed.value = next;
        wobble.value = next
          ? withSequence(
              withTiming(-wiggle, { duration: 90 }),
              withTiming(wiggle * 0.75, { duration: 120 }),
              withTiming(0, { duration: 150 }),
            )
          : 0;
        scheduleOnRN(setArmedFromUi, next);
      }
    },
    onDeactivate: (event) => {
      'worklet';
      const flicked = event.velocityX < flickSpeed && -translateX.value > flickMinimum;
      if (isArmed.value || flicked) {
        if (!isArmed.value) scheduleOnRN(setArmedFromUi, true);
        isArmed.value = true;
        translateX.value = withSpring(
          -(width.value + 40),
          { ...spring('heavy'), velocity: event.velocityX },
          (finished) => {
            if (finished !== true) return;
            scheduleOnRN(revoked);
            collapse.value = reduceMotion.value
              ? withTiming(0, { duration: 150 })
              : withSpring(0, spring('gentle'));
          },
        );
        return;
      }
      translateX.value = withSpring(0, { ...spring('bouncy'), velocity: event.velocityX });
    },
    onFinalize: () => {
      'worklet';
      if (isArmed.value) return;
      if (translateX.value !== 0) translateX.value = withSpring(0, spring('bouncy'));
    },
  });

  function handleLayout(event: LayoutChangeEvent) {
    width.value = event.nativeEvent.layout.width;
    if (collapse.value === 1) rowHeight.value = event.nativeEvent.layout.height;
  }

  function handlePress() {
    if (asSwitch) {
      haptic('toggle');
      onCheckedChange?.(!checked);
      return;
    }
    onPress?.();
  }

  function handleAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'revoke') onRevoke?.();
    if (event.nativeEvent.actionName === 'longpress') onLongPress?.();
  }

  const heldAction =
    onLongPress !== undefined && longPressLabel !== undefined
      ? [{ name: 'longpress', label: longPressLabel }]
      : [];
  const actions = [...(swipeable ? revokeAction : []), ...heldAction];

  const sideBySide = oneLine && PixelRatio.getFontScale() <= oneLineMaxFontScale;
  const reserved = longest(valueReserve);
  const accessibleLabel = label([title, spokenContext, subtitle, value, subValue, badge?.label]);
  const rowStyle = [
    styles.row,
    grouped ? styles.grouped : plate ? styles.plated : styles.listed,
    // The swipe wrapper carries the bleed, or it would clip the row's own.
    swipeable ? styles.unbled : null,
    sideBySide ? styles.sideBySide : null,
    {
      minHeight: grouped
        ? variant === 'contact'
          ? rowContactHeight
          : rowSettingHeight
        : plate
          ? rowPlateHeight
          : dense
            ? rowDenseHeight
            : rowTallHeight,
      backgroundColor: pressed
        ? theme.color.background[surface === 'card' ? 'surface-2' : 'surface-1']
        : plate
          ? theme.color.background['surface-1']
          : 'transparent',
      opacity: disabled ? theme.opacity.disabled : 1,
    },
  ];

  const content = loading ? (
    <>
      <Skeleton width={tokenLogoSize} height={tokenLogoSize} radius="full" />
      <View style={styles.text}>
        <Skeleton width="45%" height={theme.space['4']} />
        <Skeleton width="30%" height={theme.space['3']} />
      </View>
      <Skeleton width={theme.space['12'] + theme.space['4']} height={theme.space['4']} />
    </>
  ) : (
    <>
      <View
        testID="row-main"
        style={[
          styles.main,
          grouped ? styles.mainGrouped : null,
          sideBySide ? styles.mainSideBySide : null,
        ]}
      >
        {leading === undefined ? null : (
          <View
            testID="row-leading"
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            {leading}
          </View>
        )}
        <View style={[styles.text, grouped && variant === 'contact' ? styles.textContact : null]}>
          <AppText
            variant={grouped ? 'body' : 'row-title'}
            weight={grouped && variant !== 'contact' ? '500' : '600'}
            style={[
              grouped ? { lineHeight: rowSettingLines.title } : null,
              destructive ? { color: theme.color.status.danger } : null,
            ]}
          >
            {title}
          </AppText>
          {subtitle === undefined ? null : (
            <AppText
              variant={grouped ? 'footnote' : 'subhead'}
              color={grouped ? 'tertiary' : 'secondary'}
              style={grouped ? { lineHeight: rowSettingLines.subtitle } : undefined}
              {...(fitSubtitle && grouped && PixelRatio.getFontScale() <= oneLineMaxFontScale
                ? { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.85 }
                : {})}
            >
              {subtitle}
            </AppText>
          )}
        </View>
      </View>
      {value === undefined && badge === undefined && !asSwitch && !showChevron ? null : (
        <View style={[styles.trail, grouped ? styles.trailGrouped : null]}>
          {value === undefined ? null : (
            <View style={[styles.value, grouped ? styles.valueGrouped : null]}>
              {reserved === undefined ? null : (
                <AppText
                  variant={grouped ? 'callout' : 'row-title'}
                  weight={grouped ? '500' : '600'}
                  numberOfLines={grouped ? 1 : undefined}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[styles.money, grouped ? styles.moneyGrouped : null, styles.reserved]}
                >
                  {reserved}
                </AppText>
              )}
              <AppText
                variant={grouped ? 'callout' : 'row-title'}
                weight={grouped ? '500' : '600'}
                // A long label such as a phone model would push the title off its line.
                numberOfLines={grouped ? 1 : undefined}
                style={[
                  styles.money,
                  grouped ? styles.moneyGrouped : null,
                  reserved === undefined ? null : styles.reservedOver,
                  {
                    color: grouped
                      ? valueTone === 'positive'
                        ? theme.color.status.safe
                        : valueTone === 'warning'
                          ? theme.color.status.warning
                          : valueTone === 'danger'
                            ? theme.color.status.danger
                            : theme.color.text.secondary
                      : toneColors[valueTone],
                  },
                ]}
              >
                {value}
              </AppText>
              {subValue === undefined ? null : (
                <AppText
                  variant="subhead"
                  color="secondary"
                  style={[
                    styles.money,
                    subValueTone === 'default' ? null : { color: subTones[subValueTone] },
                  ]}
                >
                  {subValue}
                </AppText>
              )}
            </View>
          )}
          {badge === undefined ? null : (
            <Badge variant={badge.variant} label={badge.label} testID="row-badge" />
          )}
          {asSwitch ? (
            <View
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <Switch
                testID={`${testID}-switch`}
                label={title}
                value={checked}
                onValueChange={noop}
              />
            </View>
          ) : null}
          {showChevron && editable ? (
            <Icon
              testID="row-pencil"
              name="edit"
              size={theme.size['icon-sm']}
              color={theme.color.text.secondary}
            />
          ) : null}
          {showChevron && !editable ? (
            <Icon
              testID="row-chevron"
              name="chevR"
              size={theme.size['icon-sm']}
              color={theme.color.text.disabled}
            />
          ) : null}
        </View>
      )}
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
    <AnimatedPressable
      {...shared}
      disabled={disabled}
      accessibilityRole={asSwitch ? 'switch' : 'button'}
      accessibilityLabel={accessibleLabel}
      accessibilityActions={actions.length > 0 ? actions : undefined}
      onAccessibilityAction={actions.length > 0 ? handleAction : undefined}
      onPress={handlePress}
      onLongPress={
        onLongPress === undefined
          ? undefined
          : () => {
              haptic('selection');
              onLongPress();
            }
      }
      onLayout={physics.onLayout}
      onPressIn={() => {
        setLivePressed(true);
        physics.pressIn();
      }}
      onPressOut={() => {
        setLivePressed(false);
        physics.pressOut();
      }}
    >
      {content}
    </AnimatedPressable>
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
    <Animated.View
      style={[
        styles.swipe,
        grouped || plate ? null : styles.bled,
        plate ? styles.swipePlate : null,
        collapseStyle,
      ]}
      onLayout={handleLayout}
    >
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
          {armed ? componentCopy.swipe.release : componentCopy.swipe.swipe}
        </AppText>
        <Animated.View style={iconStyle}>
          <Icon
            name="revoke"
            size={theme.size['icon-md']}
            color={armed ? theme.color.action['on-destructive'] : theme.color.status.danger}
          />
        </Animated.View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={slideStyle}>{body}</Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

// Past this the value no longer fits beside the title, so the row wraps as it always does.
const oneLineMaxFontScale = 1.3;

const styles = StyleSheet.create({
  sideBySide: { flexWrap: 'nowrap' },
  mainSideBySide: { minWidth: 0 },
  row: {
    flexDirection: 'row',
    // Wrapping is the large-text rule: when the value would take more than 40% of the row it
    // moves under the title instead of squeezing it.
    flexWrap: 'wrap',
    alignItems: 'center',
    // A wrapped row packs its lines at the top unless told otherwise, which pins a one-line
    // title to the top edge of a row taller than its text.
    alignContent: 'center',
    columnGap: theme.space['3.5'],
    rowGap: theme.space['1'],
  },
  // A list row sits on the canvas: padded 10 all round, its touch area bleeding 10 points past
  // the content so the content lines up with the screen gutter.
  listed: {
    borderRadius: theme.radius.row,
    marginHorizontal: -rowBleed,
    padding: rowBleed,
  },
  // A settings row sits in a group card, edge to edge, and the card clips it.
  unbled: { marginHorizontal: 0 },
  plated: {
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['3.5'],
    paddingVertical: theme.space['1'],
  },
  grouped: {
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['3'],
  },
  main: {
    alignItems: 'center',
    columnGap: theme.space['3.5'],
    flexDirection: 'row',
    flexGrow: 1,
    flexShrink: 1,
    minWidth: '60%',
  },
  // A settings card is the kit's one-line row: a short value stays beside the title, and only a
  // long one or large text wraps under it.
  mainGrouped: { minWidth: '45%' },
  text: { flex: 1, minWidth: 0, gap: theme.space['0.5'] },
  // The kit sets the address 3 points under the name on the wallet card, a little looser than a row.
  textContact: { gap: theme.space['1'] },
  trail: {
    alignItems: 'center',
    columnGap: theme.space['3'],
    flexDirection: 'row',
    flexShrink: 0,
    marginLeft: 'auto',
  },
  trailGrouped: { flexShrink: 1, maxWidth: '55%' },
  value: { alignItems: 'flex-end', gap: theme.space['0.5'] },
  // In a card a long label gives way to the title instead of dropping under it.
  valueGrouped: { flexShrink: 1 },
  // Money is never truncated, shrunk or wrapped inside its number group.
  reserved: { opacity: 0 },
  // Lays the showing value over the invisible widest one, flush to the right.
  reservedOver: { position: 'absolute', right: 0 },
  money: { fontVariant: ['tabular-nums'], flexShrink: 0 },
  moneyGrouped: { flexShrink: 1 },
  bled: { marginHorizontal: -rowBleed },
  swipe: { alignSelf: 'stretch', borderRadius: theme.radius.row, overflow: 'hidden' },
  swipePlate: { borderRadius: theme.radius.tile },
  revoke: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'flex-end',
    paddingRight: theme.space['4'],
  },
});

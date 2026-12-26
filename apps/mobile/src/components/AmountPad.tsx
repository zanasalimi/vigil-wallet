import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { reduceMotion } from '../motion/reduceMotion';
import { spring, theme } from '../theme';
import { displayAmount, padKeys, pressKey, type PadKey } from './amountEntry';
import { AppText, useTextStyle } from './AppText';
import { Button } from './Button';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { useLayout } from '../layout/useLayout';
import {
  altPillHeight,
  amountLineHeight,
  amountLineHeightCompact,
  padKeyHeight,
  padKeyHeightCompact,
} from './metrics';
import { settle, useShake } from './motion';

export type AmountPreset = 'quarter' | 'half' | 'max';

export interface AmountPadProps {
  /** Plain typed text such as `12.5`; the pad adds separators for display only. */
  value: string;
  onChange: (value: string) => void;
  decimals: number;
  symbol: string;
  /** More than is held: the number turns red and shakes once, and the words say so. */
  over?: boolean;
  /** The dollar estimate, already formatted, or nothing when there is no usable price. */
  alt?: string | null;
  /** What can be spent, with its unit, such as `1.25 ETH`. It rides on the same line as the estimate. */
  available?: string | null;
  onPreset?: (preset: AmountPreset) => void;
  /** Turns the quick amounts off while the keys stay live, for a share that is not known yet. */
  presetsDisabled?: boolean;
  disabled?: boolean;
  testID?: string;
}

// The number shrinks as it grows so it never wraps: 8 characters fit at full size.
const fullSizeCharacters = 8;
const smallestScale = 0.55;

export function amountScale(characters: number): number {
  return Math.min(
    1,
    Math.max(smallestScale, fullSizeCharacters / Math.max(fullSizeCharacters, characters + 1)),
  );
}

/**
 * The scale that fits the number into the room it has. The kit's count-based scale handles the usual
 * case; this takes over when the digits are wider than that guess, so the number never wraps or is cut.
 */
export function fitScale(characters: number, naturalWidth: number, room: number): number {
  const byCount = amountScale(characters);
  if (naturalWidth <= 0 || room <= 0) return byCount;
  return Math.min(byCount, room / naturalWidth);
}

function keyLabel(key: PadKey): string {
  if (key === 'del') return componentCopy.amountPad.delete;
  if (key === '.') return componentCopy.amountPad.point;
  return key;
}

/**
 * The amount entry from the kit: a large number, an optional dollar estimate, quick amounts and
 * a pad. Typing happens here instead of in a system keyboard, so the layout never jumps and the
 * unit is always next to the number.
 */
export function AmountPad({
  value,
  onChange,
  decimals,
  symbol,
  over = false,
  alt = null,
  available = null,
  onPreset,
  presetsDisabled = false,
  disabled = false,
  testID = 'amount-pad',
}: AmountPadProps) {
  const shaker = useShake();
  const scale = useSharedValue(1);
  const pop = useSharedValue(0);
  const text = displayAmount(value);
  const empty = value === '';
  const characters = text.length;
  const { compactHeight } = useLayout();
  const valueStyle = useTextStyle(compactHeight ? 'amount-entry-sm' : 'amount-entry');
  const lineHeight = compactHeight ? amountLineHeightCompact : amountLineHeight;
  const wasOver = useRef(false);
  // The room the line has, and the width the number would take at full size: the number is laid out
  // in a box wider than the screen so it never wraps, then scaled down to fit.
  const [room, setRoom] = useState(0);
  const [natural, setNatural] = useState(0);

  useEffect(() => {
    scale.value = settle(fitScale(characters, natural, room), 'smooth');
  }, [characters, natural, room, scale]);

  // Crossing the balance rattles the number once; the red colour and the words carry the rest.
  useEffect(() => {
    if (over && !wasOver.current) {
      shaker.shake();
      haptic('warning');
    }
    wasOver.current = over;
  }, [over, shaker]);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { translateY: pop.value }],
  }));

  function press(key: PadKey) {
    if (disabled) return;
    const result = pressKey(value, key, decimals);
    if (result.rejected) {
      shaker.shake(-500);
      haptic('error');
      return;
    }
    if (!reduceMotion.value && key !== 'del') {
      pop.value = withSequence(
        withSpring(theme.space['2'], { duration: 0 }),
        withSpring(0, spring('bouncy')),
      );
    }
    haptic('selection');
    onChange(result.text);
  }

  const spoken = empty
    ? `${componentCopy.amountPad.amount}, empty`
    : `${componentCopy.amountPad.amount}, ${text} ${symbol}${over ? `, ${componentCopy.amountPad.over}` : ''}`;

  return (
    <View style={styles.column} testID={testID}>
      <View style={styles.amount}>
        <View
          style={styles.line}
          pointerEvents="none"
          onLayout={(event) => {
            setRoom(event.nativeEvent.layout.width);
          }}
        >
          <View style={styles.wide}>
            <Animated.View style={shaker.style}>
              <Animated.View style={animated}>
                <Animated.Text
                  testID="amount-value"
                  numberOfLines={1}
                  onLayout={(event) => {
                    setNatural(event.nativeEvent.layout.width);
                  }}
                  accessibilityRole="text"
                  accessibilityValue={{ text: spoken }}
                  accessibilityLiveRegion="polite"
                  style={[
                    valueStyle,
                    styles.value,
                    { minHeight: lineHeight },
                    {
                      color: empty
                        ? theme.color.text.disabled
                        : over
                          ? theme.color.status.danger
                          : theme.color.text.primary,
                    },
                  ]}
                >
                  {empty ? '0 ' : `${text} `}
                  <AppText
                    variant="title-2"
                    color="tertiary"
                    style={compactHeight ? styles.unitCompact : styles.unit}
                  >
                    {symbol}
                  </AppText>
                </Animated.Text>
              </Animated.View>
            </Animated.View>
          </View>
        </View>
        {alt === null && available === null ? null : (
          <View style={styles.alt} testID="amount-alt">
            {alt === null ? null : (
              <Icon name="swap" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
            )}
            <AppText variant="subhead" color="secondary" weight="500" style={styles.tabular}>
              {[
                alt,
                available === null
                  ? null
                  : alt === null
                    ? componentCopy.amountPad.available(available)
                    : componentCopy.amountPad.maxOf(available),
              ]
                .filter((part) => part !== null)
                .join(' · ')}
            </AppText>
          </View>
        )}
      </View>

      <View
        style={styles.presets}
        accessibilityRole="toolbar"
        accessibilityLabel={componentCopy.amountPad.presets}
      >
        {(['quarter', 'half', 'max'] as const).map((preset) => (
          <Button
            key={preset}
            variant="secondary"
            size="sm"
            width="auto"
            label={componentCopy.amountPad[preset]}
            state={disabled || presetsDisabled ? 'disabled' : 'default'}
            onPress={() => {
              onPreset?.(preset);
            }}
          />
        ))}
      </View>

      <View style={styles.pad}>
        {padKeys.map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={keyLabel(key)}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => {
              press(key);
            }}
            style={({ pressed }) => [
              styles.key,
              compactHeight ? { height: padKeyHeightCompact } : null,
              pressed ? { backgroundColor: theme.color.background['surface-1'] } : null,
            ]}
          >
            {key === 'del' ? (
              <Icon name="back" size={theme.size['icon-lg']} color={theme.color.text.primary} />
            ) : (
              <AppText variant="title-1" weight="500">
                {key}
              </AppText>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const keyBasis = '33.333%';
// Wide enough for the longest number the pad accepts at full size.
const wideLine = '600%';

const styles = StyleSheet.create({
  column: { gap: theme.space['1.5'] },
  amount: { alignItems: 'center', gap: theme.space['1.5'], paddingTop: theme.space['1'] },
  line: { alignItems: 'center', alignSelf: 'stretch' },
  wide: { alignItems: 'center', width: wideLine },
  value: {
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  unit: { fontSize: theme.typography['amount-entry'].fontSize * 0.7 },
  unitCompact: { fontSize: theme.typography['amount-entry-sm'].fontSize * 0.7 },
  alt: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: altPillHeight / 2,
    flexDirection: 'row',
    gap: theme.space['1.5'],
    height: altPillHeight,
    paddingHorizontal: theme.space['3'],
  },
  tabular: { fontVariant: ['tabular-nums'] },
  presets: { flexDirection: 'row', gap: theme.space['2'], justifyContent: 'center' },
  pad: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['1'] },
  key: {
    alignItems: 'center',
    borderRadius: theme.radius.lg,
    flexBasis: keyBasis,
    flexGrow: 1,
    height: padKeyHeight,
    justifyContent: 'center',
    maxWidth: '32.5%',
  },
});

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { spring, theme } from '../theme';
import { AppText } from './AppText';
import { Banner, type BannerProps, type BannerVariant } from './Banner';
import { haptic } from './haptics';
import { minTouchTarget } from './metrics';
import { useReducedMotion } from './useReducedMotion';

const gentle = spring('gentle');

// Danger first, because it can mean funds are at risk; plain information is last.
const priority: readonly BannerVariant[] = [
  'danger',
  'device',
  'limited-protection',
  'warning',
  'permission',
  'backup',
  'delay-note',
  'info',
];

export type StackedBanner = BannerProps & { id: string };

export interface BannerStackProps {
  banners: readonly StackedBanner[];
  testID?: string;
}

/** Banners in the order a person must see them. The stable sort keeps arrival order within a rank. */
export function orderBanners(banners: readonly StackedBanner[]): StackedBanner[] {
  return [...banners].sort((a, b) => priority.indexOf(a.variant) - priority.indexOf(b.variant));
}

const urgent: ReadonlySet<BannerVariant> = new Set(['danger', 'device', 'limited-protection']);

/**
 * Shows the most urgent banner only and folds the rest behind a "{n} more" row, on every screen
 * size. A new urgent banner buzzes once; the stack settles to its new height on the gentle spring.
 */
export function BannerStack({ banners, testID = 'banner-stack' }: BannerStackProps) {
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const ordered = orderBanners(banners);
  const top = ordered[0];
  const rest = ordered.slice(1);
  const buzzed = useRef<string | null>(null);

  useEffect(() => {
    if (top === undefined || buzzed.current === top.id) return;
    buzzed.current = top.id;
    if (urgent.has(top.variant)) haptic('warning');
  }, [top]);

  if (top === undefined) return null;
  const visible = open ? ordered : [top];
  const reflow = reduced
    ? {}
    : {
        layout: LinearTransition.springify()
          .stiffness(gentle.stiffness)
          .damping(gentle.damping)
          .mass(gentle.mass),
      };

  return (
    <Animated.View testID={testID} {...reflow} style={styles.stack}>
      {visible.map((banner) => (
        <Animated.View
          key={banner.id}
          entering={reduced ? FadeIn.duration(0) : FadeIn}
          exiting={reduced ? FadeOut.duration(0) : FadeOut}
          {...reflow}
        >
          <Banner {...banner} testID={`banner-${banner.id}`} />
        </Animated.View>
      ))}
      {rest.length === 0 ? null : (
        <Pressable
          testID="banner-more"
          accessibilityRole="button"
          accessibilityLabel={componentCopy.banner.more(rest.length)}
          accessibilityHint={componentCopy.banner.moreHint}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            setOpen((value) => !value);
          }}
          style={styles.more}
        >
          <View>
            <AppText
              variant="subhead"
              weight="600"
              color="secondary"
              importantForAccessibility="no"
            >
              {open ? componentCopy.banner.less : componentCopy.banner.more(rest.length)}
            </AppText>
          </View>
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stack: { alignSelf: 'stretch', gap: theme.space['2'] },
  more: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: minTouchTarget(),
  },
});

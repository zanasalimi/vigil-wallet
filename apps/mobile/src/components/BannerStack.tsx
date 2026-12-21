import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { spring, theme } from '../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { Banner, type BannerProps, type BannerVariant } from './Banner';
import { haptic } from './haptics';
import { minTouchTarget } from './metrics';
import { useReducedMotion } from './useReducedMotion';

// What sits below a banner slides to its new place on the smooth spring when one appears or leaves.
const smooth = spring('smooth');

// Danger first, because it can mean funds are at risk; plain information comes before the iPhone delay note, which only explains timing.
const priority: readonly BannerVariant[] = [
  'danger',
  'device',
  'limited-protection',
  'warning',
  'permission',
  'backup',
  'info',
  'delay-note',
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
 * size. A new urgent banner buzzes once; the stack settles to its new height on the smooth spring.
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
          .stiffness(smooth.stiffness)
          .damping(smooth.damping)
          .mass(smooth.mass),
      };

  return (
    <Animated.View testID={testID} {...reflow} style={styles.stack}>
      {visible.map((banner) => (
        <Banner
          key={banner.id}
          leaves={ordered.length === 1 ? 'cut' : 'fade'}
          {...banner}
          testID={`banner-${banner.id}`}
        />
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
          <View style={styles.moreLabel}>
            <AppText
              variant="subhead"
              weight="600"
              color="secondary"
              importantForAccessibility="no"
            >
              {open ? componentCopy.banner.less : componentCopy.banner.more(rest.length)}
            </AppText>
            {/* The arrow is what tells a reader this line opens something. */}
            <View
              testID="banner-more-arrow"
              style={open ? styles.arrowUp : null}
              importantForAccessibility="no-hide-descendants"
            >
              <Icon name="chevD" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
            </View>
          </View>
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  moreLabel: { flexDirection: 'row', alignItems: 'center', gap: theme.space['1'] },
  arrowUp: { transform: [{ rotate: '180deg' }] },
  stack: { alignSelf: 'stretch', gap: theme.space['2'] },
  // At the start edge with the banner's text, so it reads as part of the stack and not as a stray line.
  more: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    minHeight: minTouchTarget(),
    paddingHorizontal: theme.space['1'],
  },
});

import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { spring } from '../theme';
import { Banner, type BannerProps, type BannerVariant } from './Banner';
import { haptic } from './haptics';
import { bannerGap } from './metrics';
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
  /** False where another screen already buzzed for the same notice. */
  buzz?: boolean;
  testID?: string;
}

/** Banners in the order a person must see them. The stable sort keeps arrival order within a rank. */
export function orderBanners(banners: readonly StackedBanner[]): StackedBanner[] {
  return [...banners].sort((a, b) => priority.indexOf(a.variant) - priority.indexOf(b.variant));
}

const urgent: ReadonlySet<BannerVariant> = new Set(['danger', 'device', 'limited-protection']);

/**
 * Every banner in the order a person must see it, 14 apart as in the kit, which folds nothing.
 * A new urgent banner buzzes once unless the screen buzzed for it already; the stack settles to
 * its new height on the smooth spring.
 */
export function BannerStack({ banners, buzz = true, testID = 'banner-stack' }: BannerStackProps) {
  const reduced = useReducedMotion();
  const ordered = orderBanners(banners);
  const top = ordered[0];
  const buzzed = useRef<string | null>(null);

  useEffect(() => {
    if (top === undefined || buzzed.current === top.id) return;
    buzzed.current = top.id;
    if (buzz && urgent.has(top.variant)) haptic('warning');
  }, [top, buzz]);

  if (top === undefined) return null;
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
      {ordered.map((banner) => (
        <Banner
          key={banner.id}
          leaves={ordered.length === 1 ? 'cut' : 'fade'}
          {...banner}
          testID={`banner-${banner.id}`}
        />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stack: { alignSelf: 'stretch', gap: bannerGap },
});

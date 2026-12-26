import type { GuardianSize } from '../components/guardian';
import { useLayout } from '../layout/useLayout';

/**
 * Page geometry ported from the design kit's onboarding pages. The kit draws a 54 pt status area,
 * a 52 pt top bar and starts content 128 pt from the top; the safe area stands in for the first.
 */
export const onboardingMetrics = {
  /** Height of the bar that holds Back and the three-step progress. */
  topBar: 52,
  /** Content starts this far below the top bar, or this far below the safe area with no bar. */
  contentBelowBar: 22,
  contentWithoutBar: 74,
  /** The gap between the mark and the headline on centred steps. */
  centredTitleGap: 34,
  /** The gap between the welcome mark and its headline. */
  welcomeMarkBelow: 54,
  /** The welcome mark sits right under the page top area. */
  welcomeMarkTop: 0,
  /** The kit's plate sits 36 below the page top area and 28 above the heading. */
  plateTop: 36,
  plateBottom: 28,
  /** The kit's eyes on a centred page: 34 above and 22 below. */
  eyesTop: 34,
  eyesBottom: 22,
  /** The kit's biometrics plate sits 60 below the page top area and 40 above the heading. */
  biometricPlateTop: 60,
  biometricPlateBottom: 40,
} as const;

/** The kit's short-screen rules for the same pages, used under 700 dp tall. */
export const onboardingMetricsCompact = {
  ...onboardingMetrics,
  contentBelowBar: 6,
  contentWithoutBar: 44,
  welcomeMarkBelow: 26,
  welcomeMarkTop: 12,
  plateTop: 12,
  plateBottom: 20,
  eyesTop: 14,
  eyesBottom: 18,
  biometricPlateTop: 24,
  biometricPlateBottom: 24,
} as const;

export type OnboardingMetrics = typeof onboardingMetrics | typeof onboardingMetricsCompact;

/** The geometry of an onboarding page for the current window height. */
export function useOnboardingMetrics(): OnboardingMetrics {
  return useLayout().compactHeight ? onboardingMetricsCompact : onboardingMetrics;
}

/** The eyes on a centred page: 168 wide, 132 on a short screen, as the kit sets them. */
export function useEyesSize(): GuardianSize {
  return useLayout().compactHeight ? 'compact' : 'lg';
}

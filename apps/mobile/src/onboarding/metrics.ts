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
} as const;

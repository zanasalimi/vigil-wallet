// Surfaces, text tints and corner radii the design kit draws on overlays and the Android
// navigation bar. They are not in design-system/tokens.json yet, so they live here, named for
// what they are, until the token file carries them.

export const surfaces = {
  /** Dialog card on iOS. */
  dialog: '#1C1C1E',
  /** Dialog card on Android. */
  dialogMaterial: '#232323',
  snackbar: '#2B2B2B',
  /** The iOS toast grows out of the Dynamic Island, so it is true black like the hardware. */
  island: '#000000',
  /** The Android navigation bar: flat, one step above the canvas. */
  navigation: '#141414',
  /** The pill behind the selected navigation bar icon: white at 16%. */
  indicator: '#FFFFFF29',
  /** Body text on a warning tint, brighter than the tint's own amber so it stays readable. */
  warningText: '#E8C277',
  /** Body text on a danger tint. */
  dangerText: '#F2A3A3',
  /** The text action on a snackbar. */
  link: '#9EC1FF',
} as const;

export const shapes = {
  /** A list row's pressed and focus shape. */
  row: 20,
  snackbar: 16,
  dialog: 30,
} as const;

/** The scrim behind sheets and dialogs: black at half strength. */
export const scrimOpacity = 0.5;

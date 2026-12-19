import { Platform } from 'react-native';

import { tokens } from './tokens.generated';

/** The system monospace: Menlo on iOS, the platform's own on Android. No font file is bundled. */
export const monoFamily: string = Platform.OS === 'android' ? 'monospace' : tokens.font.family.mono;

/** The kit sets inline monospace a little smaller than the text around it, so digits keep its width. */
export const monoScale = 0.92;

/**
 * Style for monospace text at a given size. The system faces only have a regular and a bold, so
 * the weight is asked for as a weight and not as a bundled file.
 */
export function monoStyle(fontSize: number, weight: '400' | '500' | '600' = '400') {
  return {
    fontFamily: monoFamily,
    fontSize,
    fontWeight: weight,
    fontVariant: ['tabular-nums'],
  } as const;
}

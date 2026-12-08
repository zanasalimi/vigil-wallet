export const fontWeights = ['400', '500', '600'] as const;
export type FontWeight = (typeof fontWeights)[number];

// Android resolves a font by its file name and ignores fontWeight for custom families,
// so each weight is its own family. iOS uses the same names (they are the PostScript
// names), which keeps one code path and stops the system from synthesising bold.
const weightSuffix: Readonly<Record<FontWeight, string>> = {
  '400': 'Regular',
  '500': 'Medium',
  '600': 'SemiBold',
};

export function fontFamilyFor(family: string, weight: string): string {
  const suffix = (weightSuffix as Readonly<Record<string, string | undefined>>)[weight];
  if (suffix === undefined) {
    throw new Error(`No bundled ${family} file for weight ${weight}`);
  }
  return `${family}-${suffix}`;
}

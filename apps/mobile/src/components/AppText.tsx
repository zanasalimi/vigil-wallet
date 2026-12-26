import { Text, type TextProps } from 'react-native';

import { theme } from '../theme';
import { fontFamilyFor, type FontWeight } from '../theme/fonts';
import { boldened, useBoldText } from './boldText';

export type TextVariant = keyof typeof theme.typography;
export type TextColor = keyof typeof theme.color.text;

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: TextColor;
  weight?: FontWeight;
}

/** The style `AppText` applies, for components that need an animated text of their own. */
export function useTextStyle(
  variant: TextVariant,
  color: TextColor = 'primary',
  weight?: FontWeight,
) {
  const token = theme.typography[variant];
  const bold = useBoldText();
  const requested = weight ?? token.fontWeight;
  return {
    ...token,
    color: theme.color.text[color],
    fontFamily: fontFamilyFor(token.fontFamily, bold ? boldened(requested) : requested),
    fontWeight: 'normal' as const,
  };
}

/** Text in a typography token. Scales with the system font size; nothing here caps it. */
export function AppText({
  variant = 'body',
  color = 'primary',
  weight,
  style,
  ...rest
}: AppTextProps) {
  const token = theme.typography[variant];
  const bold = useBoldText();
  const requested = weight ?? token.fontWeight;
  return (
    <Text
      {...rest}
      style={[
        token,
        {
          color: theme.color.text[color],
          fontFamily: fontFamilyFor(token.fontFamily, bold ? boldened(requested) : requested),
          // The weight lives in the family name; a second weight on top would be synthesised.
          fontWeight: 'normal',
        },
        style,
      ]}
    />
  );
}

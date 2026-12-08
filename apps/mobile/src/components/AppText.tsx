import { Text, type TextProps } from 'react-native';

import { theme } from '../theme';
import { fontFamilyFor, type FontWeight } from '../theme/fonts';

export type TextVariant = keyof typeof theme.typography;
export type TextColor = keyof typeof theme.color.text;

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: TextColor;
  weight?: FontWeight;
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
  return (
    <Text
      {...rest}
      style={[
        token,
        {
          color: theme.color.text[color],
          fontFamily: fontFamilyFor(token.fontFamily, weight ?? token.fontWeight),
          // The weight lives in the family name; a second weight on top would be synthesised.
          fontWeight: 'normal',
        },
        style,
      ]}
    />
  );
}

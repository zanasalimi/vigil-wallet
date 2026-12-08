import { Text, type TextProps, type TextStyle } from 'react-native';

import { theme } from '../theme';

export type TextVariant = keyof typeof theme.typography;
export type TextColor = keyof typeof theme.color.text;

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: TextColor;
  weight?: TextStyle['fontWeight'];
}

/** Text in a typography token. Scales with the system font size; nothing here caps it. */
export function AppText({
  variant = 'body',
  color = 'primary',
  weight,
  style,
  ...rest
}: AppTextProps) {
  return (
    <Text
      {...rest}
      style={[
        theme.typography[variant],
        { color: theme.color.text[color] },
        weight === undefined ? null : { fontWeight: weight },
        style,
      ]}
    />
  );
}

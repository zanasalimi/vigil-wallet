import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { iconGlyphs } from './iconGlyphs';

export type IconName = keyof typeof iconGlyphs;

export const iconNames = Object.keys(iconGlyphs) as readonly IconName[];

const strokeWidth = 1.5;

export interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  testID?: string;
}

/** Decorative: the control or text beside an icon carries the accessible name. */
export function Icon({ name, size = 22, color, testID }: IconProps) {
  const glyphs = iconGlyphs[name];
  const stroke = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  return (
    <Svg
      {...(testID === undefined ? {} : { testID })}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {glyphs.map((glyph) => {
        switch (glyph.kind) {
          case 'path':
            return <Path key={glyph.d} d={glyph.d} {...stroke} />;
          case 'circle':
            return (
              <Circle
                key={`${String(glyph.cx)}${String(glyph.cy)}${String(glyph.r)}`}
                cx={glyph.cx}
                cy={glyph.cy}
                r={glyph.r}
                {...stroke}
              />
            );
          case 'rect':
            return (
              <Rect
                key={`${String(glyph.x)}${String(glyph.y)}${String(glyph.width)}`}
                x={glyph.x}
                y={glyph.y}
                width={glyph.width}
                height={glyph.height}
                rx={glyph.rx}
                {...stroke}
              />
            );
        }
      })}
    </Svg>
  );
}

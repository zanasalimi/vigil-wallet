import Svg, { Circle, Path } from 'react-native-svg';

import { iconGlyphs } from './iconGlyphs';
import { roundedRectPath } from './roundedRect';

export type IconName = keyof typeof iconGlyphs;

export const iconNames = Object.keys(iconGlyphs) as readonly IconName[];

// The kit draws icons at 1.7, a little heavier when small (so they hold up at 14 and 16) and
// lighter on the large plate icons.
const strokeRegular = 1.7;
const strokeSmall = 1.9;
const strokeLarge = 1.2;
const smallUpTo = 16;
const largeFrom = 56;

export function strokeFor(size: number): number {
  if (size <= smallUpTo) return strokeSmall;
  if (size >= largeFrom) return strokeLarge;
  return strokeRegular;
}

export interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  /** Overrides the weight for a control that draws its selected state with it. */
  strokeWidth?: number;
  testID?: string;
}

/** Decorative: the control or text beside an icon carries the accessible name. */
export function Icon({ name, size = 22, color, strokeWidth, testID }: IconProps) {
  const glyphs = iconGlyphs[name];
  const stroke = {
    stroke: color,
    strokeWidth: strokeWidth ?? strokeFor(size),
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
              <Path
                key={`${String(glyph.x)}${String(glyph.y)}${String(glyph.width)}`}
                d={roundedRectPath(glyph.x, glyph.y, glyph.width, glyph.height, glyph.rx)}
                {...stroke}
              />
            );
        }
      })}
    </Svg>
  );
}

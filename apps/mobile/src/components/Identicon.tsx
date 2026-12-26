import { useId } from 'react';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

import { identiconBox, identiconOf } from './identiconShape';
import type { IdenticonSize } from './metrics';

export interface IdenticonProps {
  address: string;
  size?: IdenticonSize;
  testID?: string;
}

const dotRadius = 2.2;

/** Decorative: the name or address beside it is what a screen reader reads. */
export function Identicon({ address, size = identiconBox, testID = 'identicon' }: IdenticonProps) {
  const id = useId();
  const { hue, hueEnd, dots } = identiconOf(address);
  const half = identiconBox / 2;
  return (
    <Svg
      testID={testID}
      width={size}
      height={size}
      viewBox={`0 0 ${String(identiconBox)} ${String(identiconBox)}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={`hsl(${String(hue)}, 75%, 70%)`} />
          <Stop offset="1" stopColor={`hsl(${String(hueEnd)}, 70%, 56%)`} />
        </LinearGradient>
      </Defs>
      <Circle cx={half} cy={half} r={half} fill={`url(#${id})`} />
      {dots.map((dot) => (
        <Circle
          key={`${String(dot.x)}-${String(dot.y)}`}
          cx={dot.x}
          cy={dot.y}
          r={dotRadius}
          fill={`hsla(${String(hue)}, 60%, 14%, 0.85)`}
        />
      ))}
    </Svg>
  );
}

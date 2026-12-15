import Svg, { Circle, Path } from 'react-native-svg';

export const iconNames = [
  'send',
  'receive',
  'scan',
  'copy',
  'check',
  'chevron-right',
  'chevron-left',
  'chevron-down',
  'clock',
  'close',
  'share',
  'home',
  'settings',
  'info',
  'camera',
  'wifi-off',
  'warning',
  'lock',
  'cloud',
  'file',
  'key',
  'globe',
  'approvals',
  'vault',
  'bell',
  'revoke',
] as const;
export type IconName = (typeof iconNames)[number];

// Outline glyphs on a 24 point grid, drawn with a round 2 point stroke.
const paths: Readonly<Record<IconName, string>> = {
  send: 'M7 17L17 7M9 7h8v8',
  receive: 'M17 7L7 17M15 17H7V9',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  'chevron-right': 'M9 6l6 6-6 6',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevron-down': 'M6 9l6 6 6-6',
  clock: 'M12 7v5l3 2',
  close: 'M6 6l12 12M18 6L6 18',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  settings: 'M4 8h9M17 8h3M4 16h3M11 16h9',
  info: 'M12 11v5M12 8h.01',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4z',
  'wifi-off': 'M3 3l18 18M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 3.2-2M12 20h.01',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  cloud: 'M7 18h10a4 4 0 0 0 .7-7.94A5.5 5.5 0 0 0 7.1 9.2 4.4 4.4 0 0 0 7 18z',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4M10 13h4M10 17h4',
  key: 'M11 12l8-8M16 7l3 3',
  approvals: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6zM9 12l2.2 2.2L15.5 10',
  vault: 'M4 5h16v14H4zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 19v2M16 19v2',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4',
  revoke: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6zM9.5 9.5l5 5M14.5 9.5l-5 5',
  globe: 'M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
};

// Glyphs that need a circle drawn under the strokes.
const circles: Readonly<Partial<Record<IconName, readonly [number, number, number]>>> = {
  clock: [12, 12, 9],
  info: [12, 12, 9],
  camera: [12, 13, 3],
  settings: [15, 8, 2],
  key: [8, 15, 4],
  globe: [12, 12, 9],
};

export interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  testID?: string;
}

/** Decorative: the control or text beside an icon carries the accessible name. */
export function Icon({ name, size = 22, color, testID }: IconProps) {
  const circle = circles[name];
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
      {circle === undefined ? null : (
        <Circle cx={circle[0]} cy={circle[1]} r={circle[2]} stroke={color} strokeWidth={2} />
      )}
      {name === 'settings' ? <Circle cx={9} cy={16} r={2} stroke={color} strokeWidth={2} /> : null}
      <Path
        d={paths[name]}
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

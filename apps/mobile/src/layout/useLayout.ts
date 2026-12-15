import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  columnWidth,
  isCompactHeight,
  sideInset,
  windowClassFor,
  type ColumnKind,
  type Insets,
  type WindowClass,
} from './metrics';

export interface Layout {
  insets: Insets;
  /** Side padding for the column: the larger of both side insets and the gutter. */
  side: number;
  width: number;
  height: number;
  windowClass: WindowClass;
  compactHeight: boolean;
  /** Width of the centred content column for screens. */
  column: number;
}

/**
 * Insets and window size, read live so folding, split screen and rotation never need a remount.
 * The safe-area insets already include the display cutout, so the larger-of rule is theirs.
 */
export function useLayout(kind: ColumnKind = 'screen'): Layout {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  return {
    insets,
    side: sideInset(insets),
    width,
    height,
    windowClass: windowClassFor(width),
    compactHeight: isCompactHeight(height),
    column: columnWidth(width, kind),
  };
}

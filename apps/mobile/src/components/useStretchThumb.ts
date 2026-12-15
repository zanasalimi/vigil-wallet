import { useRef } from 'react';
import { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { indexAtX, thumbSprings } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';

interface ThumbArgs {
  index: number;
  count: number;
  /** Width of the area the segments share. */
  width: number;
  /** Where the first segment starts inside its parent. */
  offset: number;
  onSelect: (index: number) => void;
}

/**
 * A thumb that stretches towards where it is going: the leading edge is stiff and arrives first,
 * the far edge catches up. Also returns the drag-to-select gesture for the same track.
 */
export function useStretchThumb({ index, count, width, offset, onSelect }: ThumbArgs) {
  const segment = width / Math.max(count, 1);
  const previous = useRef(index);
  const movingRight = index >= previous.current;
  previous.current = index;

  const style = useAnimatedStyle(() => {
    const left = offset + index * segment;
    const right = left + segment;
    if (reduceMotion.value) return { left, width: right - left };
    const springs = thumbSprings(movingRight);
    const nextLeft = withSpring(left, springs.left);
    const nextRight = withSpring(right, springs.right);
    return { left: nextLeft, width: nextRight - nextLeft };
  });

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-24, 24],
    onUpdate: (event) => {
      'worklet';
      const next = indexAtX(event.x - offset, width, count);
      if (next !== index) scheduleOnRN(onSelect, next);
    },
  });

  return { style, pan };
}

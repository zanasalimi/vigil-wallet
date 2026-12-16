import { useEffect, useRef } from 'react';
import { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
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

type StretchArgs = Omit<ThumbArgs, 'onSelect'>;

/**
 * The style of a thumb that stretches towards where it is going: the leading edge is stiff and
 * arrives first, the far edge catches up.
 */
export function useStretchStyle({ index, count, width, offset }: StretchArgs) {
  const segment = width / Math.max(count, 1);
  const previous = useRef(index);
  const placed = useRef(false);
  const left = useSharedValue(offset);
  const right = useSharedValue(offset);

  useEffect(() => {
    const nextLeft = offset + index * segment;
    const nextRight = nextLeft + segment;
    // The first measured position is where the thumb starts, not somewhere it travels to.
    if (!placed.current || reduceMotion.value) {
      left.value = nextLeft;
      right.value = nextRight;
      placed.current = segment > 0;
      previous.current = index;
      return;
    }
    const springs = thumbSprings(index >= previous.current);
    previous.current = index;
    left.value = withSpring(nextLeft, springs.left);
    right.value = withSpring(nextRight, springs.right);
  }, [index, segment, offset, left, right]);

  // Each edge is its own spring, so the width is whatever lies between them.
  return useAnimatedStyle(() => ({
    left: left.value,
    width: Math.max(right.value - left.value, 0),
  }));
}

/** The stretching thumb plus the drag-to-select gesture for the same track. */
export function useStretchThumb({ index, count, width, offset, onSelect }: ThumbArgs) {
  const style = useStretchStyle({ index, count, width, offset });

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

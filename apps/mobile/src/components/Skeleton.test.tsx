import { act, render, screen } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';

import { theme } from '../theme';
import { skeletonDelayMs, skeletonSweepMs } from './metrics';
import { Skeleton, SkeletonGroup, sweepOffset, textSkeletonHeight } from './Skeleton';
import * as reduced from './useReducedMotion';

// The skeleton is hidden from assistive tech on purpose, so queries must look past that.
const hidden = { includeHiddenElements: true };

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Skeleton', () => {
  it('waits 150 ms before showing so fast responses do not flash', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(skeletonDelayMs).toBe(150);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ opacity: 0 });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(skeletonDelayMs - 1);
    });
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ opacity: 0 });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ opacity: 1 });
  });

  it('reserves its final size from the first frame so nothing shifts', async () => {
    await render(<Skeleton width={120} height={20} radius="sm" />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({
      width: 120,
      height: 20,
      borderRadius: theme.radius.sm,
    });
  });

  it('rounds its corners at 8 unless told otherwise', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ borderRadius: 8 });
    expect(theme.radius.skeleton).toBe(8);
  });

  it('accepts a percentage width', async () => {
    await render(<Skeleton width="60%" height={20} />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ width: '60%' });
  });

  it('sits on the lowest surface with a gradient layer that runs from surface 1 through 2 and back', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
    const match = /"gradient":\[([^\]]+)\]/.exec(JSON.stringify(screen.toJSON()));
    const stops = (match?.[1] ?? '').split(',').map(Number);
    const offsets = [stops[0], stops[2], stops[4], stops[6]];
    const colours = [stops[1], stops[3], stops[5], stops[7]];
    expect(offsets).toEqual([0, 0.4, 0.8, 1]);
    expect(colours[0]).toBe(colours[2]);
    expect(colours[0]).toBe(colours[3]);
    expect(colours[1]).not.toBe(colours[0]);
  });

  it('sweeps linearly once every 1.4 seconds', () => {
    expect(skeletonSweepMs).toBe(1400);
  });

  it('is hidden from screen readers/ because it carries no content', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(screen.queryByTestId('skeleton', { includeHiddenElements: false })).toBeNull();
    expect(screen.getByTestId('skeleton', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });

  it('holds still on the plain surface when reduce motion is on', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    await render(<Skeleton width={120} height={20} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(skeletonDelayMs);
    });
    expect(screen.queryByTestId('skeleton-shimmer', hidden)).toBeNull();
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('clears its timer on unmount', async () => {
    const { unmount } = await render(<Skeleton width={120} height={20} />);
    await unmount();
    const before = jest.getTimerCount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(skeletonDelayMs);
    });
    expect(jest.getTimerCount()).toBeLessThanOrEqual(before);
  });
});

describe('sweepOffset', () => {
  it("starts with the gradient's right end on the left edge", () => {
    expect(sweepOffset(0, 200)).toBe(-400);
  });

  it("ends with the gradient's left end on the right edge", () => {
    expect(sweepOffset(1, 200)).toBe(200);
  });

  it('moves at a constant speed', () => {
    expect(sweepOffset(0.5, 200) - sweepOffset(0.25, 200)).toBe(
      sweepOffset(0.25, 200) - sweepOffset(0, 200),
    );
  });
});

describe('SkeletonGroup', () => {
  it('is one busy element with a spoken label', async () => {
    await render(
      <SkeletonGroup label="Checking balances" testID="group">
        <Skeleton width="100%" height={20} />
      </SkeletonGroup>,
    );
    const group = screen.getByTestId('group');
    expect(group).toHaveProp('accessible', true);
    expect(group).toHaveProp('accessibilityLabel', 'Checking balances');
    expect(group).toBeBusy();
  });

  it('says Loading by default', async () => {
    await render(
      <SkeletonGroup testID="group">
        <Skeleton width="100%" height={20} />
      </SkeletonGroup>,
    );
    expect(screen.getByTestId('group')).toHaveProp('accessibilityLabel', 'Loading');
  });
});

describe('Skeleton from type tokens', () => {
  it('takes the line height of the token it replaces', async () => {
    await render(<Skeleton text="title-1" ratio={0.5} />);
    expect(screen.getByTestId('skeleton', { includeHiddenElements: true })).toHaveStyle({
      height: textSkeletonHeight('title-1'),
      width: '50%',
    });
    expect(textSkeletonHeight('title-1')).toBe(
      Math.ceil(theme.typography['title-1'].lineHeight * PixelRatio.getFontScale()),
    );
  });

  it('grows with the system text size', () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    expect(textSkeletonHeight('body')).toBe(theme.typography.body.lineHeight * 2);
    jest.restoreAllMocks();
  });

  it('fills the width when no ratio is given', async () => {
    await render(<Skeleton text="body" />);
    expect(screen.getByTestId('skeleton', { includeHiddenElements: true })).toHaveStyle({
      width: '100%',
    });
  });
});

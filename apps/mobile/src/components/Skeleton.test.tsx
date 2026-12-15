import { act, render, screen } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';

import { theme } from '../theme';
import { skeletonDelayMs } from './metrics';
import { Skeleton, SkeletonGroup, textSkeletonHeight } from './Skeleton';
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

  it('accepts a percentage width', async () => {
    await render(<Skeleton width="60%" height={20} />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({ width: '60%' });
  });

  it('sits on the lowest surface with a lighter shimmer layer above it', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(screen.getByTestId('skeleton', hidden)).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
    expect(screen.getByTestId('skeleton-shimmer', hidden)).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
    });
  });

  it('is hidden from screen readers because it carries no content', async () => {
    await render(<Skeleton width={120} height={20} />);
    expect(screen.queryByTestId('skeleton', { includeHiddenElements: false })).toBeNull();
    expect(screen.getByTestId('skeleton', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });

  it('holds still when reduce motion is on', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    await render(<Skeleton width={120} height={20} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(skeletonDelayMs);
    });
    expect(screen.getByTestId('skeleton-shimmer', hidden)).toHaveStyle({ opacity: 0 });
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

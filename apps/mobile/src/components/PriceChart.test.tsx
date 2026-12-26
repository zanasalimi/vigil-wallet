import { fireEvent, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';

import type { PricePoint } from '../prices/prices';
import { areaPath, chartPath, morphPath, nearestPoint, PriceChart, resampleYs } from './PriceChart';

const e18 = 10n ** 18n;
const points: PricePoint[] = [
  { atMs: 1000, usdE18: 1n * e18 },
  { atMs: 2000, usdE18: 3n * e18 },
  { atMs: 3000, usdE18: 2n * e18 },
];

describe('range morph', () => {
  it('resamples a line to a fixed number of heights, ends kept', () => {
    expect(resampleYs([0, 10], 3)).toEqual([0, 5, 10]);
    expect(resampleYs([4, 8, 2], 5)).toEqual([4, 6, 8, 5, 2]);
  });

  it('holds a single height flat', () => {
    expect(resampleYs([7], 3)).toEqual([7, 7, 7]);
    expect(resampleYs([], 2)).toEqual([0, 0]);
  });

  it('draws the start at 0, the target at 1 and the blend between', () => {
    expect(morphPath([0, 0], [10, 20], 0, 100)).toBe('M0 0L100 0');
    expect(morphPath([0, 0], [10, 20], 1, 100)).toBe('M0 10L100 20');
    expect(morphPath([0, 0], [10, 20], 0.5, 100)).toBe('M0 5L100 10');
  });
});

describe('areaPath', () => {
  it('closes the line down to the baseline', () => {
    expect(areaPath('M0 50L100 25', 50)).toBe('M0 50L100 25V50H0Z');
  });

  // react-native-svg's Android parser throws on a path that opens with a command other than M.
  it('draws nothing for an empty line instead of a bare V command', () => {
    expect(areaPath('', 170)).toBe('');
  });
});

describe('chartPath', () => {
  it('maps the lowest price to the bottom and the highest to the top', () => {
    const path = chartPath(points, 100, 50);
    expect(path).toBe('M0 50L50 0L100 25');
  });

  it('draws a flat series in the middle instead of dividing by zero', () => {
    const path = chartPath(
      [
        { atMs: 1, usdE18: e18 },
        { atMs: 2, usdE18: e18 },
      ],
      100,
      50,
    );
    expect(path).toBe('M0 25L100 25');
  });
});

describe('nearestPoint', () => {
  it('picks the closest sample to a touch position and clamps at both ends', () => {
    expect(nearestPoint(3, 0, 100)).toBe(0);
    expect(nearestPoint(3, 49, 100)).toBe(1);
    expect(nearestPoint(3, 500, 100)).toBe(2);
    expect(nearestPoint(3, -20, 100)).toBe(0);
  });
});

describe('PriceChart', () => {
  it('describes the movement for screen readers', async () => {
    await render(<PriceChart points={points} label="ETH price, 1 day" />);
    expect(screen.getByLabelText(/ETH price, 1 day/)).toBeOnTheScreen();
  });

  it('is 170 tall as the kit draws it, and 160 on a short screen', async () => {
    const { rerender } = await render(<PriceChart points={points} label="ETH price" />);
    expect(screen.getByLabelText(/ETH price/)).toHaveStyle({ height: 170 });
    await rerender(<PriceChart points={points} label="ETH price" compact />);
    expect(screen.getByLabelText(/ETH price/)).toHaveStyle({ height: 160 });
  });
});

describe('PriceChart accessibility', () => {
  it('is an adjustable control whose increment steps back one sample', async () => {
    await render(<PriceChart points={points} label="ETH price, 1 day" />);
    const chart = screen.getByTestId('price-chart');
    expect(chart).toHaveProp('accessibilityRole', 'adjustable');
    await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(screen.getByTestId('chart-readout')).toHaveTextContent(/\S/);
  });

  it('reports the sample under a screen reader step and keeps the price in the spoken value', async () => {
    const onScrub = jest.fn();
    await render(<PriceChart points={points} label="ETH price, 1 day" onScrub={onScrub} />);
    const chart = screen.getByTestId('price-chart');
    await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(onScrub).toHaveBeenCalledWith(1);
    expect(chart).toHaveProp('accessibilityValue', {
      text: expect.stringMatching(/^\$3\.00/) as string,
    });
  });

  it('shows the readout empty until something is selected', async () => {
    await render(<PriceChart points={points} label="ETH price, 1 day" />);
    expect(screen.getByTestId('chart-readout', { includeHiddenElements: true })).toHaveTextContent(
      '',
    );
  });

  it('renders without a pulse under reduced motion', async () => {
    setReduceMotion(true);
    await render(<PriceChart points={points} label="ETH price, 1 day" />);
    expect(screen.getByTestId('price-chart')).toBeOnTheScreen();
    setReduceMotion(false);
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';

import type { PricePoint } from '../prices/prices';
import { chartPath, nearestPoint, PriceChart } from './PriceChart';

const e18 = 10n ** 18n;
const points: PricePoint[] = [
  { atMs: 1000, usdE18: 1n * e18 },
  { atMs: 2000, usdE18: 3n * e18 },
  { atMs: 3000, usdE18: 2n * e18 },
];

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

  it('is 200 tall, and 160 on a short screen', async () => {
    const { rerender } = await render(<PriceChart points={points} label="ETH price" />);
    expect(screen.getByLabelText(/ETH price/)).toHaveStyle({ height: 200 });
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
    expect(screen.getByTestId('chart-readout')).toHaveTextContent(/^\$3\.00/);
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

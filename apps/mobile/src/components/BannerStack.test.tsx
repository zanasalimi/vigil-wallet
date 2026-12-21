import { fireEvent, render, screen } from '@testing-library/react-native';

import { riseOut } from '../motion/rise';
import { setReduceMotion } from '../motion/reduceMotion';
import { BannerStack, orderBanners, type StackedBanner } from './BannerStack';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const make = (id: string, variant: StackedBanner['variant']): StackedBanner => ({
  id,
  variant,
  title: `T ${id}`,
  message: `M ${id}`,
});

describe('orderBanners', () => {
  it('puts danger first, information before the delay note, and keeps arrival order within a rank', () => {
    const ordered = orderBanners([
      make('i', 'info'),
      make('b', 'backup'),
      make('w1', 'warning'),
      make('d', 'danger'),
      make('w2', 'warning'),
      make('v', 'device'),
      make('l', 'limited-protection'),
      make('n', 'delay-note'),
    ]);
    expect(ordered.map((b) => b.id)).toEqual(['d', 'v', 'l', 'w1', 'w2', 'b', 'i', 'n']);
  });
});

describe('BannerStack', () => {
  beforeEach(() => {
    jest.mocked(haptic).mockClear();
    setReduceMotion(false);
  });

  it('shows nothing for no banners', async () => {
    await render(<BannerStack banners={[]} />);
    expect(screen.queryByTestId('banner-stack')).toBeNull();
  });

  it('shows only the most urgent banner and counts the rest', async () => {
    await render(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    expect(screen.getByText('T d')).toBeOnTheScreen();
    expect(screen.queryByText('T i')).toBeNull();
    expect(screen.getByRole('button', { name: '1 more' })).toBeOnTheScreen();
  });

  it('cuts a lone banner out instead of fading it over what moves up, and fades one of several', async () => {
    const { rerender } = await render(<BannerStack banners={[make('i', 'info')]} />);
    expect(screen.getByTestId('banner-i')).not.toHaveProp('exiting');
    await rerender(<BannerStack banners={[make('i', 'info'), make('w', 'warning')]} />);
    expect(screen.getByTestId('banner-w')).toHaveProp('exiting', riseOut);
  });

  it('sets the more row at the start edge, not alone in the middle', async () => {
    await render(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    expect(screen.getByTestId('banner-more')).toHaveStyle({ alignItems: 'flex-start' });
  });

  it('draws an arrow on the more row that turns over when it is open', async () => {
    await render(<BannerStack banners={[make('a', 'info'), make('b', 'info')]} />);
    expect(
      screen.getByTestId('banner-more-arrow', { includeHiddenElements: true }),
    ).not.toHaveStyle({
      transform: [{ rotate: '180deg' }],
    });
    await fireEvent.press(screen.getByTestId('banner-more'));
    expect(screen.getByTestId('banner-more-arrow', { includeHiddenElements: true })).toHaveStyle({
      transform: [{ rotate: '180deg' }],
    });
  });

  it('has no more row for a single banner', async () => {
    await render(<BannerStack banners={[make('i', 'info')]} />);
    expect(screen.queryByTestId('banner-more')).toBeNull();
  });

  it('opens the others and folds them again', async () => {
    await render(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    await fireEvent.press(screen.getByTestId('banner-more'));
    expect(screen.getByText('T i')).toBeOnTheScreen();
    expect(screen.getByTestId('banner-more')).toHaveProp('accessibilityState', { expanded: true });
    await fireEvent.press(screen.getByTestId('banner-more'));
    expect(screen.queryByText('T i')).toBeNull();
  });

  it('buzzes once for a new urgent banner and not for information', async () => {
    const view = await render(<BannerStack banners={[make('i', 'info')]} />);
    expect(haptic).not.toHaveBeenCalled();
    await view.rerender(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    expect(haptic).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('warning');
    await view.rerender(<BannerStack banners={[make('d', 'danger'), make('i', 'info')]} />);
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it('makes room for a banner on the smooth spring', async () => {
    await render(<BannerStack banners={[make('w', 'warning')]} />);
    const { layout } = screen.getByTestId('banner-stack').props as {
      layout?: { stiffnessV?: number; dampingV?: number };
    };
    expect(layout?.stiffnessV).toBe(320);
    expect(layout?.dampingV).toBe(32);
  });

  it('does not slide the stack under reduced motion', async () => {
    setReduceMotion(true);
    await render(<BannerStack banners={[make('w', 'warning')]} />);
    expect(screen.getByTestId('banner-stack').props).not.toHaveProperty('layout');
  });

  it('still lays out under reduced motion', async () => {
    setReduceMotion(true);
    await render(<BannerStack banners={[make('w', 'warning'), make('i', 'info')]} />);
    expect(screen.getByText('T w')).toBeOnTheScreen();
  });
});

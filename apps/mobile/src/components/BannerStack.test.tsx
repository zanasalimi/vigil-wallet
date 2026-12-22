import { render, screen } from '@testing-library/react-native';

import { riseOut } from '../motion/rise';
import { setReduceMotion } from '../motion/reduceMotion';
import { BannerStack, orderBanners, type StackedBanner } from './BannerStack';
import { theme } from '../theme';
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

  it('shows every banner, most urgent first, with no folded row', async () => {
    await render(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    expect(screen.getByText('T d')).toBeOnTheScreen();
    expect(screen.getByText('T i')).toBeOnTheScreen();
    expect(screen.queryByTestId('banner-more')).toBeNull();
    const ids = screen
      .getAllByTestId(/^banner-[a-z]$/)
      .map((node) => node.props['testID'] as string);
    expect(ids).toEqual(['banner-d', 'banner-i']);
  });

  it('leaves 14 between banners, as the kit does', async () => {
    await render(<BannerStack banners={[make('i', 'info'), make('d', 'danger')]} />);
    expect(screen.getByTestId('banner-stack')).toHaveStyle({ gap: theme.space['3.5'] });
  });

  it('cuts a lone banner out instead of fading it over what moves up, and fades one of several', async () => {
    const { rerender } = await render(<BannerStack banners={[make('i', 'info')]} />);
    expect(screen.getByTestId('banner-i')).not.toHaveProp('exiting');
    await rerender(<BannerStack banners={[make('i', 'info'), make('w', 'warning')]} />);
    expect(screen.getByTestId('banner-w')).toHaveProp('exiting', riseOut);
  });

  it('stays quiet when the screen already buzzed for the same notice elsewhere', async () => {
    await render(<BannerStack buzz={false} banners={[make('d', 'danger')]} />);
    expect(haptic).not.toHaveBeenCalled();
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

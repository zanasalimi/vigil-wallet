import { theme } from './index';

// The design kit's own numbers. A token that drifts from them changes every component that reads it.
describe('kit values in the tokens', () => {
  it('dims the screen behind overlays to half', () => {
    expect(theme.opacity.scrim).toBe(0.5);
  });

  it('colours the overlay surfaces', () => {
    expect(theme.color.background.dialog).toBe('#1C1C1E');
    expect(theme.color.background['dialog-material']).toBe('#232323');
    expect(theme.color.background.snackbar).toBe('#2B2B2B');
    expect(theme.color.background.navigation).toBe('#141414');
    expect(theme.color.background.island).toBe('#000000');
    expect(theme.color.background.indicator).toBe('#FFFFFF29');
    expect(theme.color.text.link).toBe('#9EC1FF');
  });

  it('rounds rows, snackbars, dialogs and skeletons', () => {
    expect(theme.radius.row).toBe(20);
    expect(theme.radius.snackbar).toBe(16);
    expect(theme.radius.dialog).toBe(30);
    expect(theme.radius.skeleton).toBe(8);
  });

  it('sizes the navigation bar and times the toasts', () => {
    expect(theme.size['nav-bar']).toBe(72);
    expect(theme.motion.duration['toast-capsule']).toBe(2600);
    expect(theme.motion.duration['toast-snackbar']).toBe(3400);
  });

  it('keeps the half-point type steps the kit uses', () => {
    expect(theme.typography['row-title'].fontSize).toBe(16.5);
    expect(theme.typography.message.fontSize).toBe(14.5);
    expect(theme.typography.detail.fontSize).toBe(13.5);
    expect(theme.typography['item-title'].fontSize).toBe(15.5);
    expect(theme.size['icon-base']).toBe(24);
    expect(theme.typography.label.fontSize).toBe(12.5);
    expect(theme.typography.tag.fontSize).toBe(11.5);
    expect(theme.typography['token-amount'].fontSize).toBe(34);
    expect(theme.typography['amount-entry'].fontSize).toBe(64);
    expect(theme.space['0.75']).toBe(3);
    expect(theme.space['1.75']).toBe(7);
  });

  it('tracks the large type as tightly as the kit does', () => {
    expect(theme.typography['display-lg'].letterSpacing).toBe(-0.05 * 52);
    expect(theme.typography.display.letterSpacing).toBeCloseTo(-0.045 * 44);
    expect(theme.typography['title-1'].letterSpacing).toBeCloseTo(-0.035 * 28);
    expect(theme.typography['title-2'].letterSpacing).toBeCloseTo(-0.03 * 22);
  });

  it('shrinks the lock title, welcome headline and typed amount on a short screen', () => {
    expect(theme.typography['title-sm'].fontSize).toBe(24);
    expect(theme.typography['display-sm'].fontSize).toBe(34);
    expect(theme.typography['amount-entry-sm'].fontSize).toBe(50);
    expect(theme.typography['page-title-sm'].fontSize).toBe(28);
  });

  it('sets copy, notes and captions in regular weight, as the kit does by default', () => {
    for (const name of [
      'body',
      'callout',
      'message',
      'subhead',
      'detail',
      'footnote',
      'caption',
    ] as const) {
      expect(theme.typography[name].fontWeight).toBe('400');
    }
    expect(theme.typography.headline.fontWeight).toBe('600');
  });
});

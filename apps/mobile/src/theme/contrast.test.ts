import { theme } from './index';

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe('token contrast', () => {
  it('keeps destructive button text at the large-text AA ratio', () => {
    expect(
      contrast(theme.color.action['on-destructive'], theme.color.action.destructive),
    ).toBeGreaterThanOrEqual(3);
  });

  it('keeps informational text at AA on every surface it sits on', () => {
    for (const surface of [
      theme.color.background.canvas,
      theme.color.background['surface-1'],
      theme.color.background.sheet,
    ]) {
      expect(contrast(theme.color.text.secondary, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws control outlines at 3:1 against the surfaces they sit on', () => {
    for (const surface of [theme.color.background.canvas, theme.color.background['surface-1']]) {
      expect(contrast(theme.color.border.control, surface)).toBeGreaterThanOrEqual(3);
    }
  });
});

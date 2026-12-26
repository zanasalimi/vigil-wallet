import { render, screen } from '@testing-library/react-native';
import jsQR from 'jsqr';

import { theme } from '../theme';
import { QrCode } from './QrCode';
import {
  alignmentCentres,
  alignmentModules,
  alignmentRingRadius,
  alignmentStroke,
  dotRadius,
  finderCoreRadius,
  finderModules,
  finderRingRadius,
  qrGeometry,
  qrModules,
} from './qrGeometry';

const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const scale = 10;

function insideRoundRect(
  px: number,
  py: number,
  rect: { x: number; y: number; width: number; height: number; r: number },
): boolean {
  const cx = Math.min(Math.max(px, rect.x + rect.r), rect.x + rect.width - rect.r);
  const cy = Math.min(Math.max(py, rect.y + rect.r), rect.y + rect.height - rect.r);
  const inBox =
    px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
  return inBox && (px - cx) ** 2 + (py - cy) ** 2 <= rect.r ** 2;
}

// Draws the styled geometry on a white bitmap, the way the SVG does, so a real decoder can read it.
function rasterise(text: string): { data: Uint8ClampedArray; side: number } {
  const geometry = qrGeometry(text);
  const side = geometry.total * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  const ink = (x: number, y: number) => {
    const at = (y * side + x) * 4;
    data[at] = 0;
    data[at + 1] = 0;
    data[at + 2] = 0;
  };
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const mx = (x + 0.5) / scale;
      const my = (y + 0.5) / scale;
      const onDot = geometry.dots.some(
        (dot) => (mx - dot.x) ** 2 + (my - dot.y) ** 2 <= dotRadius ** 2,
      );
      const onFinder = geometry.finders.some((f) => {
        const outer = {
          x: f.x,
          y: f.y,
          width: finderModules,
          height: finderModules,
          r: finderRingRadius + 0.5,
        };
        const inner = {
          x: f.x + 1,
          y: f.y + 1,
          width: finderModules - 2,
          height: finderModules - 2,
          r: finderRingRadius - 0.5,
        };
        const core = { x: f.x + 2, y: f.y + 2, width: 3, height: 3, r: finderCoreRadius };
        return (
          (insideRoundRect(mx, my, outer) && !insideRoundRect(mx, my, inner)) ||
          insideRoundRect(mx, my, core)
        );
      });
      const onAlignment = geometry.alignments.some((a) => {
        const outer = {
          x: a.x + 0.5 - alignmentStroke / 2,
          y: a.y + 0.5 - alignmentStroke / 2,
          width: alignmentModules - 1 + alignmentStroke,
          height: alignmentModules - 1 + alignmentStroke,
          r: alignmentRingRadius + alignmentStroke / 2,
        };
        const inner = {
          x: a.x + 0.5 + alignmentStroke / 2,
          y: a.y + 0.5 + alignmentStroke / 2,
          width: alignmentModules - 1 - alignmentStroke,
          height: alignmentModules - 1 - alignmentStroke,
          r: alignmentRingRadius - alignmentStroke / 2,
        };
        return insideRoundRect(mx, my, outer) && !insideRoundRect(mx, my, inner);
      });
      const { mark } = geometry;
      const onMark = insideRoundRect(mx, my, {
        x: mark.x,
        y: mark.y,
        width: mark.size,
        height: mark.size,
        r: mark.size * 0.32,
      });
      if (onDot || onFinder || onAlignment || onMark) ink(x, y);
    }
  }
  return { data, side };
}

describe('qrModules', () => {
  it('is deterministic and square', () => {
    const first = qrModules(address);
    expect(qrModules(address)).toEqual(first);
    expect(first.dark).toHaveLength(first.size * first.size);
  });

  it('has the finder pattern in the top left corner', () => {
    const { size, dark } = qrModules(address);
    for (let i = 0; i < 7; i += 1) {
      expect(dark[i]).toBe(true);
      expect(dark[i * size]).toBe(true);
    }
  });
});

describe('qrGeometry', () => {
  it('keeps the quiet zone clear on every side', () => {
    const { total, dots } = qrGeometry(address);
    for (const dot of dots) {
      expect(dot.x).toBeGreaterThan(4);
      expect(dot.x).toBeLessThan(total - 4);
      expect(dot.y).toBeGreaterThan(4);
      expect(dot.y).toBeLessThan(total - 4);
    }
  });

  it('draws three finders, none at the bottom right', () => {
    const { finders, total } = qrGeometry(address);
    expect(finders).toHaveLength(3);
    expect(finders.some((f) => f.x > total / 2 && f.y > total / 2)).toBe(false);
  });

  it('clears modules under the centre mark and keeps the mark inside the clear square', () => {
    const { dots, clear, mark } = qrGeometry(address);
    expect(
      dots.filter(
        (d) =>
          d.x > clear.x &&
          d.x < clear.x + clear.size &&
          d.y > clear.y &&
          d.y < clear.y + clear.size,
      ),
    ).toHaveLength(0);
    expect(mark.x).toBeGreaterThanOrEqual(clear.x);
    expect(mark.x + mark.size).toBeLessThanOrEqual(clear.x + clear.size);
  });
});

describe('styled QR decodes', () => {
  it.each([address, 'vigil:pair?x=abcdefghijklmnopqrstuvwxyz0123456789', 'a'.repeat(120)])(
    'reads back %s',
    (text) => {
      const { data, side } = rasterise(text);
      const found = jsQR(data, side, side);
      expect(found?.data).toBe(text);
    },
  );
});

describe('QrCode', () => {
  it('is a white plate with an accessible description', async () => {
    await render(<QrCode value={address} label="QR code of your address" />);
    const card = screen.getByLabelText('QR code of your address');
    expect(card).toHaveStyle({
      backgroundColor: theme.color.text.primary,
      width: theme.size['qr-code'],
      borderRadius: theme.radius.plate,
    });
    expect(card).toHaveProp('accessibilityRole', 'image');
  });
});

describe('alignmentCentres', () => {
  it('has none for version 1 and one for version 2', () => {
    expect(alignmentCentres(1)).toEqual([]);
    expect(alignmentCentres(2)).toEqual([{ x: 18, y: 18 }]);
  });

  it('spaces version 7 on 6, 22 and 38 without touching the finders', () => {
    const centres = alignmentCentres(7);
    expect(centres).toHaveLength(6);
    expect(centres).toContainEqual({ x: 22, y: 22 });
    expect(centres).not.toContainEqual({ x: 6, y: 6 });
  });
});

describe('QrCode centre', () => {
  it('shows a caller’s centre in place of the still eyes', async () => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    await render(<QrCode value={address} label="Your address" centre={<Text>mark</Text>} />);
    expect(screen.getByText('mark')).toBeOnTheScreen();
  });
});

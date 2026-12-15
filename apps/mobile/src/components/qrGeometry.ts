import QRCode from 'qrcode';

/** Dark modules of the QR code for `text`, row by row. */
export function qrModules(text: string): { size: number; version: number; dark: boolean[] } {
  // Level H repairs up to 30% damage, which is what pays for the centre mark.
  const code = QRCode.create(text, { errorCorrectionLevel: 'H' });
  return {
    size: code.modules.size,
    version: code.version,
    dark: Array.from(code.modules.data, (value) => value === 1),
  };
}

/** Centres of the alignment patterns, from the ISO 18004 spacing rule. */
export function alignmentCentres(version: number): { x: number; y: number }[] {
  if (version < 2) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const interval = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const positions = [size - 7];
  for (let i = 1; i < count - 1; i += 1) positions.unshift((positions[0] ?? 0) - interval);
  positions.unshift(6);
  const last = positions.length - 1;
  const centres: { x: number; y: number }[] = [];
  positions.forEach((x, i) => {
    positions.forEach((y, j) => {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!onFinder) centres.push({ x, y });
    });
  });
  return centres;
}

export const quietModules = 4;
export const finderModules = 7;

// Share of the code's width the dark centre mark covers, and the share cleared around it.
const markShare = 0.27;
const clearShare = 0.33;

// Ring and core corner radii, in modules, as the three finder patterns are drawn.
export const finderRingRadius = 2.1;
export const finderCoreRadius = 1.05;
export const dotRadius = 0.4;
export const alignmentModules = 5;
export const alignmentRingRadius = 1.3;
export const alignmentStroke = 0.9;

export interface QrGeometry {
  /** Modules along one side, quiet zone included. */
  total: number;
  /** Centre of each round dot, in modules from the plate corner. */
  dots: { x: number; y: number }[];
  /** Top-left corner of each alignment pattern, drawn as a ring with a dot in it. */
  alignments: { x: number; y: number }[];
  /** Top-left corner of each finder pattern. */
  finders: { x: number; y: number }[];
  /** Square cleared in the middle, and the dark mark drawn inside it. */
  clear: { x: number; y: number; size: number };
  mark: { x: number; y: number; size: number };
}

function inFinder(x: number, y: number, size: number): boolean {
  const far = size - finderModules;
  return (
    (x < finderModules && y < finderModules) ||
    (x >= far && y < finderModules) ||
    (x < finderModules && y >= far)
  );
}

/** Where every shape of the styled code goes. Pure, so a test can draw it and read it back. */
export function qrGeometry(text: string): QrGeometry {
  const { size, version, dark } = qrModules(text);
  const clearSize = Math.ceil(size * clearShare);
  const clearStart = Math.floor((size - clearSize) / 2);
  // A pattern that would touch the cleared middle stays as plain dots; error correction covers it.
  const centres = alignmentCentres(version).filter(
    (c) =>
      c.x + 2 < clearStart ||
      c.x - 2 >= clearStart + clearSize ||
      c.y + 2 < clearStart ||
      c.y - 2 >= clearStart + clearSize,
  );
  const dots: QrGeometry['dots'] = [];
  dark.forEach((on, index) => {
    if (!on) return;
    const x = index % size;
    const y = Math.floor(index / size);
    if (inFinder(x, y, size)) return;
    if (centres.some((c) => Math.abs(c.x - x) <= 2 && Math.abs(c.y - y) <= 2)) return;
    if (
      x >= clearStart &&
      x < clearStart + clearSize &&
      y >= clearStart &&
      y < clearStart + clearSize
    )
      return;
    dots.push({ x: x + quietModules + 0.5, y: y + quietModules + 0.5 });
  });
  for (const c of centres) dots.push({ x: c.x + quietModules + 0.5, y: c.y + quietModules + 0.5 });
  const far = size - finderModules + quietModules;
  const markSize = size * markShare;
  const middle = quietModules + size / 2;
  return {
    total: size + quietModules * 2,
    dots,
    alignments: centres.map((c) => ({ x: c.x - 2 + quietModules, y: c.y - 2 + quietModules })),
    finders: [
      { x: quietModules, y: quietModules },
      { x: far, y: quietModules },
      { x: quietModules, y: far },
    ],
    clear: { x: clearStart + quietModules, y: clearStart + quietModules, size: clearSize },
    mark: { x: middle - markSize / 2, y: middle - markSize / 2, size: markSize },
  };
}

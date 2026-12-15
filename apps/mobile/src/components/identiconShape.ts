export interface IdenticonDot {
  x: number;
  y: number;
}

export interface IdenticonShape {
  hue: number;
  hueEnd: number;
  dots: IdenticonDot[];
}

const boxSize = 44;
const columns = 3;
const rows = 5;
const origin = 10;
const pitch = 6;

/**
 * A small face for an address: a gradient disc with a mirrored dot pattern. The same address
 * always draws the same picture, whatever the case it was typed in, so a changed address is
 * visible at a glance. It is a hint, never a substitute for reading the address.
 */
export function identiconOf(address: string): IdenticonShape {
  let hash = 0;
  for (const char of address.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const dots: IdenticonDot[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (((hash >> (row * columns + column)) & 1) === 0) continue;
      for (const mirrored of new Set([column, 4 - column])) {
        dots.push({ x: origin + mirrored * pitch, y: origin + row * pitch });
      }
    }
  }
  return { hue, hueEnd: (hue + 40) % 360, dots };
}

export const identiconBox = boxSize;

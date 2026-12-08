// Controls, soft hyphen, bidirectional overrides and isolates, zero-width and other invisible
// formatting characters, as inclusive code point ranges. Line breaks and tabs are not listed:
// they are turned into spaces instead.
const invisibleRanges: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x61c, 0x61c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
];

function isInvisible(codePoint: number): boolean {
  return invisibleRanges.some(([low, high]) => codePoint >= low && codePoint <= high);
}

/**
 * Text a dapp supplied, made safe to draw: nothing invisible, nothing that reorders the
 * characters around it, one line, and a bounded length. It is never turned into a link.
 */
export function sanitizeDappText(text: string, maxLength: number): string {
  const visible = Array.from(text)
    .filter((character) => !isInvisible(character.codePointAt(0) ?? 0))
    .join('');
  const cleaned = visible.replace(/\s+/g, ' ').trim();
  const characters = Array.from(cleaned);
  if (characters.length <= maxLength) return cleaned;
  return `${characters
    .slice(0, maxLength - 1)
    .join('')
    .trimEnd()}…`;
}

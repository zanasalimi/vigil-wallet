import { groupDigits } from '../money/amount';

export type PadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'del';

export const padKeys: readonly PadKey[] = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '.',
  '0',
  'del',
];

// Long enough for any real balance, short enough that the number never overflows the screen.
const maxCharacters = 24;

export interface KeyResult {
  text: string;
  /** The key did nothing: the pad shakes and plays the error haptic. */
  rejected: boolean;
}

/** What one pad key does to the typed text. The text stays plain ASCII for the parser. */
export function pressKey(text: string, key: PadKey, decimals: number): KeyResult {
  const keep = { text, rejected: true };
  if (key === 'del') {
    return text === '' ? keep : { text: text.slice(0, -1), rejected: false };
  }
  if (key === '.') {
    if (text.includes('.') || decimals === 0 || text.length >= maxCharacters) return keep;
    return { text: text === '' ? '0.' : `${text}.`, rejected: false };
  }
  if (text.length >= maxCharacters) return keep;
  const fraction = text.split('.')[1];
  if (fraction !== undefined && fraction.length >= decimals) return keep;
  return { text: text === '0' ? key : `${text}${key}`, rejected: false };
}

/** The typed text with thousands separators, never rounded or reformatted beyond that. */
export function displayAmount(text: string): string {
  if (text === '') return '';
  const [whole = '', fraction] = text.split('.');
  const head = groupDigits(whole === '' ? '0' : whole);
  return fraction === undefined ? head : `${head}.${fraction}`;
}

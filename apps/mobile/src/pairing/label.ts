import { Platform } from 'react-native';

const maxBytes = 24;
const fallback = 'Phone';

/** The label the other phone shows: plain text, at most 24 bytes, never cut inside a character. */
export function sanitizeLabel(raw: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const encoder = new TextEncoder();
  let label = '';
  for (const character of cleaned) {
    if (encoder.encode(label + character).length > maxBytes) break;
    label += character;
  }
  return label.trim() === '' ? fallback : label;
}

/**
 * What the other phone is told: only the platform, never the hardware model. A model string such as
 * "sdk_gphone64_x86_64" identifies the device and means nothing to the person reading it.
 */
export function deviceLabel(): string {
  if (Platform.OS === 'android') return 'Android phone';
  return Platform.OS === 'ios' ? 'iPhone' : fallback;
}

/**
 * Whether a label from a peer looks like a hardware model (build codes, emulator names). Pairings made
 * before the label stopped carrying the model still hold such strings, and they must not be drawn.
 */
export function looksLikeModel(label: string): boolean {
  const text = label.trim();
  return text.includes('_') || /^[A-Za-z]{1,4}-?[A-Za-z]?\d{2,}[A-Za-z0-9]*$/.test(text);
}

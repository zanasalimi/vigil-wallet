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

/** The phone's model where the system tells us, so each side recognises the other. */
export function deviceLabel(): string {
  if (Platform.OS === 'android') {
    const model: unknown = Platform.constants.Model;
    return sanitizeLabel(typeof model === 'string' ? model : fallback);
  }
  return sanitizeLabel(Platform.OS === 'ios' ? 'iPhone' : fallback);
}

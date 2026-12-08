import { deviceLabel, sanitizeLabel } from './label';

describe('device label', () => {
  it('keeps a plain name', () => {
    expect(sanitizeLabel('Pixel 8')).toBe('Pixel 8');
  });

  it('cuts to 24 bytes without splitting a character', () => {
    const cut = sanitizeLabel('é'.repeat(20));
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(24);
    expect(cut).toBe('é'.repeat(12));
  });

  it('drops control characters and trims', () => {
    expect(sanitizeLabel('  Pi\u0000xel\n  ')).toBe('Pixel');
  });

  it('falls back to a generic name when nothing is left', () => {
    expect(sanitizeLabel('\u0001\u0002')).toBe('Phone');
    expect(deviceLabel()).not.toBe('');
  });
});

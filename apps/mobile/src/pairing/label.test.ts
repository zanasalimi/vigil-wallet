import { Platform } from 'react-native';
import { deviceLabel, looksLikeModel, sanitizeLabel } from './label';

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

  it('never sends the hardware model', () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'constants', {
      configurable: true,
      value: { Model: 'sdk_gphone64_x86_64' },
    });
    expect(deviceLabel()).toBe('Android phone');
  });

  it('recognises hardware model strings and keeps people names', () => {
    expect(looksLikeModel('sdk_gphone64_x86_64')).toBe(true);
    expect(looksLikeModel('SM-S918B')).toBe(true);
    expect(looksLikeModel('Sam')).toBe(false);
    expect(looksLikeModel("Ana's phone")).toBe(false);
  });
});

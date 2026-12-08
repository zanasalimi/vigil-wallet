import { resolveToken, theme } from './theme';

describe('resolveToken', () => {
  const tokens = {
    color: { white: { $value: '#FFFFFF' }, gray: { '700': { $value: '#A1A1A8' } } },
    semantic: { text: { primary: { $value: '{color.white}' } } },
    space: { '4': { $value: '16px' }, gutter: { $value: '{space.4}' } },
  };

  it('returns literal values', () => {
    expect(resolveToken(tokens, 'color.gray.700')).toBe('#A1A1A8');
  });

  it('follows references', () => {
    expect(resolveToken(tokens, 'semantic.text.primary')).toBe('#FFFFFF');
    expect(resolveToken(tokens, 'space.gutter')).toBe('16px');
  });

  it('throws on a missing token rather than falling back', () => {
    expect(() => resolveToken(tokens, 'color.pink')).toThrow('Unknown design token: color.pink');
  });

  it('throws on a reference cycle', () => {
    const cyclic = { a: { $value: '{b}' }, b: { $value: '{a}' } };
    expect(() => resolveToken(cyclic, 'a')).toThrow('Design token reference cycle at a');
  });
});

describe('theme', () => {
  it('resolves semantic colours from the design tokens', () => {
    expect(theme.color.canvas).toBe('#000000');
    expect(theme.color.textPrimary).toBe('#FFFFFF');
    expect(theme.color.safe).toBe('#34D35A');
    expect(theme.color.danger).toBe('#FF4D4D');
  });

  it('converts pixel tokens to numbers', () => {
    expect(theme.space.gutter).toBe(16);
    expect(theme.radius.md).toBe(18);
    expect(theme.size.rowMin).toBe(60);
  });
});

describe('theme typography', () => {
  it('resolves size, line height and weight from the type scale', () => {
    expect(theme.type.title).toEqual({ fontSize: 22, lineHeight: 28, fontWeight: 600 });
    expect(theme.type.body).toEqual({ fontSize: 16, lineHeight: 22, fontWeight: 500 });
  });
});

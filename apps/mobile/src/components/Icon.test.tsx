import { render, screen } from '@testing-library/react-native';

import { Icon, iconNames, strokeFor } from './Icon';

describe('Icon', () => {
  it('draws every glyph of the set', async () => {
    for (const name of iconNames) {
      await render(<Icon name={name} color="#fff" testID={`icon-${name}`} />);
      expect(screen.getByTestId(`icon-${name}`, { includeHiddenElements: true })).toBeTruthy();
    }
    expect(iconNames.length).toBeGreaterThanOrEqual(70);
  });

  it('is hidden from screen readers', async () => {
    await render(<Icon name="send" color="#fff" testID="i" />);
    expect(screen.getByTestId('i', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });
});

describe('Icon stroke', () => {
  it('draws regular icons at the kit weight and small ones a little bolder', () => {
    expect(strokeFor(22)).toBe(1.7);
    expect(strokeFor(18)).toBe(1.7);
    expect(strokeFor(16)).toBe(1.9);
    expect(strokeFor(14)).toBe(1.9);
  });

  it('draws the large plate icon thinner so it does not look heavy', () => {
    expect(strokeFor(56)).toBe(1.2);
  });

  it('lets the tab bar ask for its own weight', async () => {
    await render(<Icon name="home" color="#fff" size={24} strokeWidth={2.25} testID="i" />);
    expect(JSON.stringify(screen.toJSON())).toContain('"strokeWidth":2.25');
  });
});

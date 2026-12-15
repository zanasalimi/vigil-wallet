import { render, screen } from '@testing-library/react-native';

import { Icon, iconNames } from './Icon';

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

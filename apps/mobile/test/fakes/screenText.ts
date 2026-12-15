import { screen } from '@testing-library/react-native';

/** Every piece of text on screen, in tree order, so two renders can be compared word for word. */
export function screenTexts(): unknown[] {
  return screen.getAllByText(/./).map((node) => node.props['children'] as unknown);
}

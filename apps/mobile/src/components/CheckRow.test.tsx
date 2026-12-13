import { render, screen } from '@testing-library/react-native';

import { CheckRow } from './CheckRow';

describe('CheckRow', () => {
  it.each([
    ['pass', 'Done'],
    ['fail', 'Not yet'],
    ['loading', 'Checking'],
  ] as const)('says %s in words, not only in colour', async (state, word) => {
    await render(<CheckRow label="Funded" state={state} testID="row" />);
    expect(screen.getByText('Funded')).toBeOnTheScreen();
    expect(screen.getByTestId('row')).toHaveAccessibilityValue({ text: word });
    expect(screen.getByText(word)).toBeOnTheScreen();
  });
});

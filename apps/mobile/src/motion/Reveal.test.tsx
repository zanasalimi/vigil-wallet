import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Reveal, reveal } from './Reveal';

describe('Reveal', () => {
  it('holds its content back until it is revealed', async () => {
    const { rerender } = await render(
      <Reveal index={0} revealed={false} testID="piece">
        <Text>Hello</Text>
      </Reveal>,
    );
    expect(screen.getByTestId('piece')).toHaveStyle({ opacity: 0 });
    await rerender(
      <Reveal index={0} revealed testID="piece">
        <Text>Hello</Text>
      </Reveal>,
    );
    expect(screen.getByText('Hello')).toBeOnTheScreen();
  });

  it('keeps the kit numbers for the two staggers', () => {
    expect(reveal.onboardingStart).toBe(60);
    expect(reveal.onboardingStep).toBe(40);
    expect(reveal.lockStart).toBe(80);
    expect(reveal.lockStep).toBe(45);
  });
});

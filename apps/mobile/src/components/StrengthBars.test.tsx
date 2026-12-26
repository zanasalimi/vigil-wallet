import { render, screen } from '@testing-library/react-native';

import { backupPasswordCopy } from '../copy/backup';
import { StrengthBars } from './StrengthBars';

describe('StrengthBars', () => {
  it.each([0, 1, 2, 3, 4] as const)('says the words for a score of %i', async (score) => {
    await render(<StrengthBars score={score} />);
    expect(screen.getByText(backupPasswordCopy.strength[score])).toBeOnTheScreen();
    expect(screen.getAllByTestId('strength-bar-track')).toHaveLength(4);
  });

  it('fills as many bars as the score, never a colour alone', async () => {
    await render(<StrengthBars score={3} />);
    expect(screen.getByTestId('strength-bars')).toHaveProp(
      'accessibilityLabel',
      backupPasswordCopy.strength[3],
    );
    expect(screen.getAllByTestId('strength-bar-filled')).toHaveLength(3);
  });
});

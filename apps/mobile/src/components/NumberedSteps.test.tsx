import { render, screen } from '@testing-library/react-native';

import { NumberedSteps } from './NumberedSteps';

describe('NumberedSteps', () => {
  it('numbers each step and shows its title and hint', async () => {
    await render(
      <NumberedSteps
        steps={[
          { title: 'Restart the phone', hint: 'Then open Vigil again' },
          { title: 'Still stuck?', hint: 'Restore your wallet on another phone' },
        ]}
      />,
    );
    expect(screen.getByText('1')).toBeOnTheScreen();
    expect(screen.getByText('2')).toBeOnTheScreen();
    expect(screen.getByText('Restart the phone')).toBeOnTheScreen();
    expect(screen.getByText('Restore your wallet on another phone')).toBeOnTheScreen();
  });

  it('reads each step as one line, number first', async () => {
    await render(<NumberedSteps steps={[{ title: 'Restart', hint: 'Then open Vigil' }]} />);
    expect(screen.getByLabelText('1. Restart. Then open Vigil')).toBeOnTheScreen();
  });
});

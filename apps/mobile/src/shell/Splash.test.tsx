import { render, screen } from '@testing-library/react-native';

import { Splash } from './Splash';

describe('Splash', () => {
  it('shows the guardian and the name on black, and keeps the boot test id', async () => {
    await render(<Splash />);
    expect(screen.getByTestId('booting')).toBeOnTheScreen();
    expect(screen.getByLabelText('Vigil')).toBeOnTheScreen();
  });
});

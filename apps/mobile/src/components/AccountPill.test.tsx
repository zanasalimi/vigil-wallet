import { render, screen } from '@testing-library/react-native';

import { AccountPill } from './AccountPill';

describe('AccountPill', () => {
  it('names the account once, for screen readers', async () => {
    await render(<AccountPill name="Main" />);
    expect(screen.getByLabelText('Main')).toBeOnTheScreen();
  });

  it('draws the first letter in a round monogram', async () => {
    await render(<AccountPill name="savings" />);
    expect(screen.getByText('S', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('falls back to a question mark for an empty name', async () => {
    await render(<AccountPill name="  " />);
    expect(screen.getByText('?', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});

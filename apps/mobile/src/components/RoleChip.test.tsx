import { render, screen } from '@testing-library/react-native';

import { RoleChip, vaultRoles } from './RoleChip';
import { theme } from '../theme';

describe('RoleChip', () => {
  it.each([
    ['owner', 'Owner'],
    ['guardian', 'Guardian'],
  ] as const)('%s says its word', async (role, word) => {
    await render(<RoleChip role={role} />);
    expect(screen.getByText(word)).toBeOnTheScreen();
  });

  it('is the same grey for every role, so colour never carries the role', async () => {
    for (const role of vaultRoles) {
      await render(<RoleChip role={role} testID={`chip-${role}`} />);
      expect(screen.getByTestId(`chip-${role}`)).toHaveStyle({
        backgroundColor: theme.color.background['surface-2'],
      });
    }
  });
});

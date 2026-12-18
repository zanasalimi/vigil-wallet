import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { SectionHeader } from './SectionHeader';

describe('SectionHeader', () => {
  it('is a header in quiet text', async () => {
    await render(<SectionHeader title="Security" />);
    expect(screen.getByRole('header', { name: 'Security' })).toHaveStyle({
      color: theme.color.text.tertiary,
      paddingTop: theme.space['6'],
      paddingBottom: theme.space['2'],
    });
  });
});

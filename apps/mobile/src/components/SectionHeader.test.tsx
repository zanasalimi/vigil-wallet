import { fireEvent, render, screen } from '@testing-library/react-native';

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

  it('offers an action at the trailing edge that a screen reader reaches as a button', async () => {
    const onPress = jest.fn();
    await render(<SectionHeader title="Address book" action={{ label: 'Edit', onPress }} />);
    expect(screen.getByRole('header', { name: 'Address book' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has no button without an action', async () => {
    await render(<SectionHeader title="Security" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

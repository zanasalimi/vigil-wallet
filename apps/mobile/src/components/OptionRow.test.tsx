import { fireEvent, render, screen } from '@testing-library/react-native';

import { OptionRow } from './OptionRow';

describe('OptionRow', () => {
  it('reads as one button with its title and sentence', async () => {
    await render(
      <OptionRow icon="key" title="Recovery phrase" subtitle="The 12 words." onPress={jest.fn()} />,
    );
    expect(
      screen.getByRole('button', { name: 'Recovery phrase, The 12 words.' }),
    ).toBeOnTheScreen();
  });

  it('goes on at once when tapped', async () => {
    const onPress = jest.fn();
    await render(
      <OptionRow
        icon="file"
        title="Backup file"
        subtitle="A file."
        onPress={onPress}
        testID="row"
      />,
    );
    await fireEvent.press(screen.getByTestId('row'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

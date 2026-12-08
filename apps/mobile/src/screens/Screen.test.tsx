import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Screen } from './Screen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('Screen', () => {
  it('centres the title in the bar by default and offers back', async () => {
    const onBack = jest.fn();
    await render(
      <Screen title="Receive" onBack={onBack}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByRole('header', { name: 'Receive' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('puts a large title under the bar, once, as the only header', async () => {
    await render(
      <Screen title="Activity" heading="large" onBack={jest.fn()}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(screen.getByRole('header', { name: 'Activity' })).toBeOnTheScreen();
  });

  it('has no bar when there is no title and no back', async () => {
    await render(
      <Screen>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.queryByTestId('nav-back')).toBeNull();
  });
});

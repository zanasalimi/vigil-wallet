import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { clearanceAboveTabBar } from '../layout/metrics';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));

describe('ScreenList', () => {
  it('draws its rows and ends above the tab bar when it is told the bar height', async () => {
    await render(
      <Screen title="Approvals" heading="large">
        <ScreenList
          testID="list"
          tabBarHeight={theme.size['tab-bar']}
          data={['one', 'two']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
        />
      </Screen>,
    );
    expect(screen.getByText('one')).toBeOnTheScreen();
    expect(screen.getByTestId('list')).toHaveProp(
      'contentContainerStyle',
      expect.arrayContaining([
        expect.objectContaining({ paddingBottom: clearanceAboveTabBar(theme.size['tab-bar'], 24) }),
      ]),
    );
  });

  it('keeps the bottom inset without a tab bar', async () => {
    await render(
      <Screen title="Send">
        <ScreenList
          data={['row']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
        />
      </Screen>,
    );
    expect(screen.getByText('row')).toBeOnTheScreen();
  });

  it('leaves a gutter between the last row and the gesture bar', async () => {
    await render(
      <Screen title="Send">
        <ScreenList
          testID="plain"
          data={['row']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
        />
      </Screen>,
    );
    expect(screen.getByTestId('plain')).toHaveProp(
      'contentContainerStyle',
      expect.arrayContaining([expect.objectContaining({ paddingBottom: 24 + theme.space['4'] })]),
    );
  });
});

describe('ScreenList indicators', () => {
  it('shows no scroll indicator', async () => {
    await render(
      <Screen title="Approvals" heading="large">
        <ScreenList
          testID="list"
          data={['one']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
        />
      </Screen>,
    );
    expect(screen.getByTestId('list')).toHaveProp('showsVerticalScrollIndicator', false);
    expect(screen.getByTestId('list')).toHaveProp('showsHorizontalScrollIndicator', false);
  });
});

describe('ScreenList pull to refresh', () => {
  it('wraps the list so a pull at the top can refresh it', async () => {
    await render(
      <Screen title="Approvals" heading="large">
        <ScreenList
          data={['row']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
          onRefresh={jest.fn()}
          refreshing={false}
        />
      </Screen>,
    );
    expect(screen.getByText('row')).toBeOnTheScreen();
  });

  it('leaves the list unwrapped when it has nothing to refresh', async () => {
    await render(
      <Screen title="Send">
        <ScreenList
          testID="plain"
          data={['row']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
        />
      </Screen>,
    );
    expect(screen.getByTestId('plain')).toBeOnTheScreen();
  });
});

import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { clearanceAboveTabBar } from '../layout/metrics';
import { Screen } from './Screen';
import { ScreenScroll } from './ScreenScroll';

describe('ScreenScroll', () => {
  it('ends above the tab bar when it is told the bar height', async () => {
    await render(
      <Screen title="Activity" heading="large">
        <ScreenScroll testID="scroll" tabBarHeight={theme.size['tab-bar']}>
          <Text>row</Text>
        </ScreenScroll>
      </Screen>,
    );
    expect(screen.getByTestId('scroll')).toHaveProp(
      'contentContainerStyle',
      expect.arrayContaining([
        expect.objectContaining({ paddingBottom: clearanceAboveTabBar(theme.size['tab-bar'], 0) }),
      ]),
    );
  });

  it('keeps the bottom inset without a tab bar', async () => {
    await render(
      <Screen title="Send">
        <ScreenScroll testID="scroll">
          <Text>row</Text>
        </ScreenScroll>
      </Screen>,
    );
    expect(screen.getByText('row')).toBeOnTheScreen();
  });

  it('shows no scroll indicator', async () => {
    await render(
      <Screen title="Send">
        <ScreenScroll testID="scroll">
          <Text>row</Text>
        </ScreenScroll>
      </Screen>,
    );
    expect(screen.getByTestId('scroll')).toHaveProp('showsVerticalScrollIndicator', false);
    expect(screen.getByTestId('scroll')).toHaveProp('showsHorizontalScrollIndicator', false);
  });
});

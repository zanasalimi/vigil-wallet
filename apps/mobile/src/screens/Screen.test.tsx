import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { ScreenList } from './ScreenList';
import { ScreenScroll } from './ScreenScroll';
import { Screen } from './Screen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('Screen padded', () => {
  it('insets its content by the screen gutter when asked, and not otherwise', async () => {
    const first = await render(
      <Screen title="Withdraw" padded>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('screen-content')).toHaveStyle({
      paddingHorizontal: theme.space['screen-gutter'],
    });
    await first.unmount();
    await render(
      <Screen title="Withdraw">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.queryByTestId('screen-content')).toBeNull();
  });
});

describe('Screen scroll edge', () => {
  it('fades content into the canvas under a large-title bar, and only there', async () => {
    await render(
      <Screen title="Settings" heading="large">
        <Text>body</Text>
      </Screen>,
    );
    const fade = screen.getByTestId('screen-edge-fade', { includeHiddenElements: true });
    expect(fade).toHaveProp('pointerEvents', 'none');
    expect(fade).toHaveStyle({ position: 'absolute' });
  });

  it('draws no fade on a screen with a plain bar', async () => {
    await render(
      <Screen title="Send">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.queryByTestId('screen-edge-fade', { includeHiddenElements: true })).toBeNull();
  });
});

describe('Screen bar centre', () => {
  it('keeps a pill in the bar centre in place of the collapsing title', async () => {
    await render(
      <Screen title="Approvals" heading="large" barCentre={<Text>pill</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('pill')).toBeOnTheScreen();
    expect(screen.queryByTestId('bar-title', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole('header', { name: 'Approvals' })).toBeOnTheScreen();
  });

  it('centres the pill even though a pill aligns itself to the start', async () => {
    await render(
      <Screen title="Approvals" heading="large" barCentre={<Text>pill</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('bar-centre')).toHaveStyle({ alignSelf: 'center' });
  });
});

describe('Screen', () => {
  it('starts below the kit status bar even when the system inset is smaller', async () => {
    await render(
      <Screen title="Receive">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('screen')).toHaveStyle({ paddingTop: theme.size['status-bar-ios'] });
  });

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

  it('draws a custom bar title and still names the page for a screen reader', async () => {
    await render(
      <Screen title="Ethereum" titleNode={<Text testID="logo-title">logo</Text>} onBack={jest.fn()}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('logo-title')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Ethereum' })).toBeOnTheScreen();
  });

  it('offers Close instead of Back on a screen that opens over the others', async () => {
    const onBack = jest.fn();
    await render(
      <Screen title="Receive" onBack={onBack} leading="close">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByLabelText('Close')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Back')).toBeNull();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('lets a long title use two lines and a text button take the width it needs', async () => {
    await render(
      <Screen
        title="A very long screen title"
        trailing={<Text testID="lock">Lock this phone</Text>}
      >
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByRole('header')).toHaveProp('numberOfLines', 2);
    expect(screen.getByTestId('lock').parent?.parent).not.toHaveStyle({ width: 48 });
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

  it('closes the bar to 56 when a large title has nothing in it', async () => {
    await render(
      <Screen title="Settings" heading="large" emptyBar>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('screen-header')).toHaveStyle({
      minHeight: theme.size['touch-min-android'] + theme.space['2'],
    });
  });

  it('keeps the full bar height when the large title has buttons beside it', async () => {
    await render(
      <Screen title="Activity" heading="large">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('screen-header')).toHaveStyle({
      minHeight: theme.size['touch-min-android'] + theme.space['3'],
    });
  });

  it('sets the large title at the kit page title size', async () => {
    await render(
      <Screen title="Activity" heading="large">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByRole('header', { name: 'Activity' })).toHaveStyle({
      fontSize: theme.typography['page-title'].fontSize,
      paddingTop: theme.space['1.5'],
      paddingBottom: theme.space['3.5'],
    });
    expect(theme.typography['page-title'].fontSize).toBe(30);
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

describe('Screen footer', () => {
  it('pins the footer under the content', async () => {
    await render(
      <Screen title="Send" footer={<Text>Continue</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('Continue')).toBeOnTheScreen();
  });
});

describe('Screen large title', () => {
  it('keeps a bar title for the collapsed state, hidden from screen readers', async () => {
    await render(
      <Screen title="Activity" heading="large">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByTestId('bar-title', { includeHiddenElements: true })).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
    expect(screen.getAllByRole('header')).toHaveLength(1);
  });
});

describe('Screen large title in a scroll view', () => {
  it('scrolls away with the content, so no empty band is left under the bar', async () => {
    await render(
      <Screen title="Settings" heading="large">
        <ScreenScroll testID="scroller">
          <Text>row</Text>
        </ScreenScroll>
      </Screen>,
    );
    const heading = screen.getByRole('header', { name: 'Settings' });
    let node = heading.parent;
    let inside = false;
    while (node !== null) {
      if (node.props['testID'] === 'scroller') inside = true;
      node = node.parent;
    }
    expect(inside).toBe(true);
    expect(screen.getAllByRole('header')).toHaveLength(1);
  });

  it('is drawn once inside a list too', async () => {
    await render(
      <Screen title="Activity" heading="large">
        <ScreenList
          data={['one']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Text>{item}</Text>}
          ListHeaderComponent={<Text>chip</Text>}
        />
      </Screen>,
    );
    expect(screen.getAllByRole('header', { name: 'Activity' })).toHaveLength(1);
    expect(screen.getByText('chip')).toBeOnTheScreen();
    expect(screen.getByText('one')).toBeOnTheScreen();
  });
});

describe('Screen start', () => {
  it('fills the left of the bar when there is no back button, and yields to it otherwise', async () => {
    const first = await render(
      <Screen title="Vault" start={<Text>Test mode</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByText('Test mode')).toBeOnTheScreen();
    await first.unmount();
    await render(
      <Screen title="Vault" onBack={jest.fn()} start={<Text>Test mode</Text>}>
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.queryByText('Test mode')).toBeNull();
  });
});

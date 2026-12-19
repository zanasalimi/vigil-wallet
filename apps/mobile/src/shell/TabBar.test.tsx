import { Platform } from 'react-native';
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';

import { navBarMinInset, navIndicator } from '../components/metrics';
import { clearanceAboveTabBar } from '../layout/metrics';
import { theme } from '../theme';
import { TabBar, useTabBarClearance, type TabBarItem } from './TabBar';

let mockInsetBottom = 20;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: mockInsetBottom, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const items = (focused: string): TabBarItem[] => [
  { key: 'home', label: 'Home', testID: 'tab-home', focused: focused === 'home', icon: null },
  {
    key: 'settings',
    label: 'Settings',
    testID: 'tab-settings',
    focused: focused === 'settings',
    icon: null,
  },
];

afterEach(() => {
  mockInsetBottom = 20;
});

describe('TabBar', () => {
  it('labels every tab and marks the open one as selected', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByRole('tab', { name: /^Home/ })).toBeSelected();
    expect(screen.getByRole('tab', { name: /^Settings/ })).not.toBeSelected();
  });

  it('keeps the test ids the end-to-end flows use', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-home')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-settings')).toBeOnTheScreen();
  });

  it('reports the tab that was pressed', async () => {
    const onSelect = jest.fn();
    await render(<TabBar items={items('home')} onSelect={onSelect} />);
    await fireEvent.press(screen.getByTestId('tab-settings'));
    expect(onSelect).toHaveBeenCalledWith('settings');
  });

  it('is a flat bar the full width of the screen, 72 tall plus the system inset', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(theme.size['nav-bar']).toBe(72);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({
      backgroundColor: theme.color.background.navigation,
      height: theme.size['nav-bar'] + navBarMinInset,
      paddingBottom: navBarMinInset,
    });
  });

  it("treats a gesture-navigation inset of up to 24 as the kit's 16", async () => {
    mockInsetBottom = 24;
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({ paddingBottom: navBarMinInset });
  });

  it('keeps a tall inset such as the iPhone home indicator', async () => {
    mockInsetBottom = 34;
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({ paddingBottom: 34 });
  });

  it('keeps 16 below the icons on a phone with no bottom inset', async () => {
    mockInsetBottom = 0;
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({
      height: theme.size['nav-bar'] + navBarMinInset,
      paddingBottom: navBarMinInset,
    });
  });

  it('puts a 64 by 32 pill at 12 from the top behind the open tab', async () => {
    await render(<TabBar items={items('settings')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-thumb')).toHaveStyle({ top: 12, height: navIndicator.height });
    expect(screen.getByTestId('tab-pill')).toHaveStyle({
      width: navIndicator.width,
      height: navIndicator.height,
      borderRadius: navIndicator.height / 2,
      backgroundColor: theme.color.background.indicator,
    });
  });

  it('shows the open tab label in white and the rest quieter', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    const open = screen.getByText('Home', { includeHiddenElements: true });
    const shut = screen.getByText('Settings', { includeHiddenElements: true });
    expect(open).toHaveStyle({ color: theme.color.text.primary, fontSize: 12 });
    expect(shut).toHaveStyle({ color: theme.color.text.secondary, fontSize: 12 });
  });

  it('shows the name of the open tab only', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-home-label')).toHaveStyle({ opacity: 1 });
    expect(screen.getByTestId('tab-settings-label')).toHaveStyle({ opacity: 0 });
  });

  it('moves the name up 4 as it appears', async () => {
    await render(<TabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-home-label')).toHaveStyle({ transform: [{ translateY: 0 }] });
    expect(screen.getByTestId('tab-settings-label')).toHaveStyle({
      transform: [{ translateY: -4 }],
    });
  });
});

describe('useTabBarClearance', () => {
  const platform = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'android';
  });
  afterEach(() => {
    Platform.OS = platform;
  });

  it('clears the floating bar and its gap from the edge on iOS', async () => {
    Platform.OS = 'ios';
    const { result } = await renderHook(() => useTabBarClearance());
    expect(result.current).toBe(
      clearanceAboveTabBar(theme.size['tab-bar'] + theme.size['tab-bar-offset'], 0),
    );
  });

  it('clears the bar and a tall system inset', async () => {
    mockInsetBottom = 34;
    const { result } = await renderHook(() => useTabBarClearance());
    expect(result.current).toBe(clearanceAboveTabBar(theme.size['nav-bar'], 34));
  });

  it('clears the 16 minimum when there is no inset', async () => {
    mockInsetBottom = 0;
    const { result } = await renderHook(() => useTabBarClearance());
    expect(result.current).toBe(clearanceAboveTabBar(theme.size['nav-bar'], navBarMinInset));
  });
});

describe('TabBar spoken label', () => {
  it('says the position, selection and waiting count', async () => {
    await render(
      <TabBar
        items={[
          { key: 'a', label: 'Vault', focused: true, icon: null, badge: 3 },
          { key: 'b', label: 'Home', focused: false, icon: null },
        ]}
        onSelect={jest.fn()}
      />,
    );
    expect(
      screen.getByRole('tab', { name: 'Vault, tab 1 of 2, selected, 3 waiting' }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Home, tab 2 of 2' })).toBeOnTheScreen();
  });
});

describe('TabBar badge', () => {
  it('draws the waiting count on the tab, capped so it stays small', async () => {
    await render(
      <TabBar
        items={[
          { key: 'a', label: 'Vault', focused: true, icon: null, badge: 3, testID: 'tab-vault' },
          { key: 'b', label: 'Home', focused: false, icon: null, badge: 40, testID: 'tab-home' },
          { key: 'c', label: 'Settings', focused: false, icon: null, testID: 'tab-settings' },
        ]}
        onSelect={jest.fn()}
      />,
    );
    expect(within(screen.getByTestId('tab-vault-badge')).getByText('3')).toBeOnTheScreen();
    expect(within(screen.getByTestId('tab-home-badge')).getByText('9+')).toBeOnTheScreen();
    expect(screen.queryByTestId('tab-settings-badge')).toBeNull();
  });
});

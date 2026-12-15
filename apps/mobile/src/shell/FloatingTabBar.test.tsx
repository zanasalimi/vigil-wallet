import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { theme } from '../theme';
import { FloatingTabBar, type TabBarItem } from './FloatingTabBar';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 20, left: 0, right: 0 }),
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

describe('FloatingTabBar', () => {
  it('labels every tab and marks the open one as selected', async () => {
    await render(<FloatingTabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByRole('tab', { name: /^Home/ })).toBeSelected();
    expect(screen.getByRole('tab', { name: /^Settings/ })).not.toBeSelected();
  });

  it('keeps the test ids the end-to-end flows use', async () => {
    await render(<FloatingTabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-home')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-settings')).toBeOnTheScreen();
  });

  it('reports the tab that was pressed', async () => {
    const onSelect = jest.fn();
    await render(<FloatingTabBar items={items('home')} onSelect={onSelect} />);
    await fireEvent.press(screen.getByTestId('tab-settings'));
    expect(onSelect).toHaveBeenCalledWith('settings');
  });

  it('floats above the system inset, with a thumb under the open tab', async () => {
    await render(<FloatingTabBar items={items('settings')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({ minHeight: theme.size['tab-bar'] });
    expect(screen.getByTestId('tab-thumb')).toBeOnTheScreen();
  });

  it('shows the open tab label in primary text and the rest quieter', async () => {
    await render(<FloatingTabBar items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByText('Home')).toHaveStyle({ color: theme.color.text.primary });
    expect(screen.getByText('Settings')).toHaveStyle({ color: theme.color.text.secondary });
  });
});

describe('FloatingTabBar spoken label', () => {
  it('says the position, selection and waiting count', async () => {
    await render(
      <FloatingTabBar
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

describe('FloatingTabBar badge', () => {
  it('draws the waiting count on the tab, capped so it stays small', async () => {
    await render(
      <FloatingTabBar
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

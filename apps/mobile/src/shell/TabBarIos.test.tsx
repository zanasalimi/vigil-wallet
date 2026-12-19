import { fireEvent, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';
import type { TabBarItem } from './TabBar';
import { TabBarIos } from './TabBarIos';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const items = (focused: string, badge = 0): TabBarItem[] => [
  { key: 'home', label: 'Home', testID: 'tab-home', focused: focused === 'home', icon: null },
  {
    key: 'vault',
    label: 'Vault',
    testID: 'tab-vault',
    focused: focused === 'vault',
    icon: null,
    ...(badge > 0 ? { badge } : {}),
  },
];

describe('TabBarIos', () => {
  it('labels every tab and marks the open one as selected', async () => {
    await render(<TabBarIos items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByRole('tab', { name: /^Home/ })).toBeSelected();
    expect(screen.getByRole('tab', { name: /^Vault/ })).not.toBeSelected();
  });

  it('shows icons only, as the kit does on iOS', async () => {
    await render(<TabBarIos items={items('home')} onSelect={jest.fn()} />);
    expect(screen.queryByText('Home')).toBeNull();
    expect(screen.queryByText('Vault')).toBeNull();
  });

  it('is a 64 tall pill with a 27 radius pill behind the open tab', async () => {
    await render(<TabBarIos items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({
      height: theme.size['tab-bar'],
      borderRadius: theme.radius.full,
    });
    expect(screen.getByTestId('tab-thumb')).toHaveStyle({
      borderRadius: 27,
      backgroundColor: theme.color.background['tab-thumb'],
    });
    expect(theme.size['tab-bar-offset']).toBe(28);
  });

  it('lights the rim with a soft glint, and drops it under reduced motion', async () => {
    await render(<TabBarIos items={items('home')} onSelect={jest.fn()} />);
    expect(screen.getByTestId('tab-glint')).toBeOnTheScreen();
    await screen.unmount();
    setReduceMotion(true);
    await render(<TabBarIos items={items('home')} onSelect={jest.fn()} />);
    expect(screen.queryByTestId('tab-glint')).toBeNull();
    setReduceMotion(false);
  });

  it('reports the tab that was pressed', async () => {
    const onSelect = jest.fn();
    await render(<TabBarIos items={items('home')} onSelect={onSelect} />);
    await fireEvent.press(screen.getByTestId('tab-vault'));
    expect(onSelect).toHaveBeenCalledWith('vault');
  });

  it('says the waiting count out loud and caps the shown number', async () => {
    await render(<TabBarIos items={items('home', 12)} onSelect={jest.fn()} />);
    expect(screen.getByText('9+')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-vault-badge')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: /12/ })).toBeOnTheScreen();
  });
});

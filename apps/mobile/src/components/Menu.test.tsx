import { useState } from 'react';
import { AccessibilityInfo, Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { mockBackButton } from '../../test/backButton';
import { theme } from '../theme';
import { OverlayProvider } from './Overlay';
import {
  Menu,
  menuGeometry,
  menuMaxHeight,
  menuWidth,
  pickCloseDelayMs,
  type MenuProps,
  type MenuRowData,
} from './Menu';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const main: MenuRowData = {
  id: 'w1',
  kind: 'wallet',
  title: 'Main',
  subtitle: '$12,480.32',
  address: '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F',
  selected: true,
  label: 'Main, $12,480.32, selected',
};
const savings: MenuRowData = {
  ...main,
  id: 'w2',
  title: 'Savings',
  subtitle: '$48,210.07',
  selected: false,
  label: 'Savings, $48,210.07, not selected',
};
const vault: MenuRowData = {
  id: 'v1',
  kind: 'vault',
  title: 'My vault',
  subtitle: '$96,000.00 \u00b7 24h delay',
  selected: false,
  label: 'My vault, vault, 24h delay, $96,000.00, not selected',
};

function setup(overrides: Partial<MenuProps> = {}) {
  const props: MenuProps = {
    visible: true,
    anchor: { x: 16, y: 60, height: 44 },
    label: 'Wallet menu',
    closeLabel: 'Close the wallet menu',
    rows: [main, savings, vault],
    action: { label: 'Add or import', hint: 'Add a wallet' },
    onPick: jest.fn(),
    onAction: jest.fn(),
    onClose: jest.fn(),
    platform: 'ios',
    ...overrides,
  };
  return props;
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('Menu', () => {
  it('is not drawn while closed or without an anchor', async () => {
    await render(<Menu {...setup({ visible: false })} />);
    expect(screen.queryByTestId('menu')).toBeNull();
    await screen.unmount();
    await render(<Menu {...setup({ anchor: null })} />);
    expect(screen.queryByTestId('menu')).toBeNull();
  });

  it('is a menu with a name, one radio-style row per entry and the pinned action', async () => {
    await render(<Menu {...setup()} />);
    const menu = screen.getByTestId('menu');
    expect(menu).toHaveProp('accessibilityRole', 'menu');
    expect(menu).toHaveProp('accessibilityLabel', 'Wallet menu');
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    expect(screen.getByTestId('menu-row-w1')).toHaveProp('accessibilityLabel', main.label);
    expect(screen.getByTestId('menu-row-w1')).toHaveProp('accessibilityState', { checked: true });
    expect(screen.getByTestId('menu-row-w2')).toHaveProp('accessibilityState', { checked: false });
    expect(screen.getByRole('button', { name: 'Add or import' })).toBeOnTheScreen();
    expect(screen.getByTestId('menu-separator')).toBeOnTheScreen();
  });

  it('draws a wallet with its identicon and a vault with the vault icon, and says the second line', async () => {
    await render(<Menu {...setup()} />);
    expect(screen.getAllByTestId('identicon', { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getAllByTestId('menu-vault-face')).toHaveLength(1);
    expect(
      screen.getByText('$96,000.00 \u00b7 24h delay', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
  });

  it('sets the row title at 15.5 and the second line at 13.5, as the kit menu does', async () => {
    await render(<Menu {...setup()} />);
    const second = screen.getByText('$96,000.00 \u00b7 24h delay', { includeHiddenElements: true });
    expect(second).toHaveStyle({ fontSize: theme.typography.detail.fontSize });
    expect(theme.typography['item-title'].fontSize).toBe(15.5);
  });

  it('shows the explainer line above the rows only when it is given', async () => {
    await render(<Menu {...setup({ explainer: 'One recovery phrase makes all your wallets.' })} />);
    expect(screen.getByText('One recovery phrase makes all your wallets.')).toBeOnTheScreen();
    await screen.unmount();
    await render(<Menu {...setup()} />);
    expect(screen.queryByText(/One recovery phrase/)).toBeNull();
  });

  it('omits the separator and the action when there is none', async () => {
    const bare = setup();
    delete bare.action;
    await render(<Menu {...bare} />);
    expect(screen.queryByTestId('menu-separator')).toBeNull();
    expect(screen.queryByTestId('menu-action')).toBeNull();
  });

  it('picks a row, then closes after the beat that lets the check land', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await fireEvent.press(screen.getByTestId('menu-row-w2'));
    expect(props.onPick).toHaveBeenCalledWith('w2');
    expect(props.onClose).not.toHaveBeenCalled();
    await act(() => {
      jest.advanceTimersByTime(pickCloseDelayMs);
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('closes without a pick when the chosen row is pressed again', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await fireEvent.press(screen.getByTestId('menu-row-w1'));
    await act(() => {
      jest.advanceTimersByTime(pickCloseDelayMs);
    });
    expect(props.onPick).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('runs the pinned action and closes', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await fireEvent.press(screen.getByTestId('menu-action'));
    expect(props.onAction).toHaveBeenCalledTimes(1);
    await act(() => {
      jest.advanceTimersByTime(pickCloseDelayMs);
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once on a tap outside it and on the system back', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Close the wallet menu' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('stops a pending close when it goes away', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await fireEvent.press(screen.getByTestId('menu-row-w2'));
    await screen.unmount();
    await act(() => {
      jest.advanceTimersByTime(pickCloseDelayMs);
    });
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('Menu surface', () => {
  it('blurs what is behind it on iOS', async () => {
    await render(<Menu {...setup()} />);
    expect(screen.getByTestId('menu-blur')).toBeOnTheScreen();
  });

  it('is a solid surface on Android', async () => {
    await render(<Menu {...setup({ platform: 'android' })} />);
    expect(screen.queryByTestId('menu-blur')).toBeNull();
  });

  it('stays solid when the person asked for less transparency', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);
    await render(<Menu {...setup()} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('menu-blur')).toBeNull();
  });
});

describe('menu geometry', () => {
  it('uses the taller, rounder rows on iOS and the flat ones on Android', () => {
    expect(menuGeometry('ios')).toMatchObject({ rowHeight: 52, rowRadius: 18, radius: 24 });
    expect(menuGeometry('android')).toMatchObject({ rowHeight: 48, rowRadius: 0, radius: 16 });
  });

  it('is at most 290 wide, and narrower where the window leaves less than its gutters', () => {
    expect(menuWidth(430)).toBe(290);
    expect(menuWidth(300)).toBe(268);
  });

  it('ends above the home indicator: the room is what is left below the menu top', () => {
    expect(menuMaxHeight(800, 100, 30)).toBe(662);
  });

  it('never goes negative in a window too short for it', () => {
    expect(menuMaxHeight(100, 300, 30)).toBe(0);
  });
});

describe('Menu leaving', () => {
  it('stays drawn through its exit, stops taking taps, then goes', async () => {
    const props = setup();
    await render(<Menu {...props} />);
    await screen.rerender(<Menu {...props} visible={false} anchor={null} />);
    expect(screen.getByTestId('menu')).toBeOnTheScreen();
    const root = screen.getByTestId('menu').parent;
    expect(root).toHaveProp('pointerEvents', 'none');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByTestId('menu')).toBeNull();
  });

  it('draws every row in the same frame as the panel, with no entrance of its own', async () => {
    await render(<Menu {...setup()} />);
    for (const id of ['w1', 'w2', 'v1']) {
      expect(screen.getByTestId(`menu-row-${id}`).parent).not.toHaveProp('entering');
    }
  });
});

describe('Menu opening', () => {
  function Harness() {
    const [visible, setVisible] = useState(false);
    return (
      <OverlayProvider>
        <Pressable
          testID="pill"
          onPress={() => {
            setVisible(true);
          }}
        >
          <Text>Main</Text>
        </Pressable>
        <Menu
          {...setup({
            visible,
            onClose: () => {
              setVisible(false);
            },
          })}
        />
      </OverlayProvider>
    );
  }

  it('opens on the first tap every time, even straight after a close', async () => {
    await render(<Harness />);
    for (let round = 0; round < 3; round += 1) {
      await fireEvent.press(screen.getByTestId('pill', { includeHiddenElements: true }));
      expect(screen.getByTestId('menu')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('menu-scrim'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2000);
      });
      expect(screen.queryByTestId('menu')).toBeNull();
    }
    await fireEvent.press(screen.getByTestId('pill'));
    expect(screen.getByTestId('menu')).toBeOnTheScreen();
  });

  it('closes on Android back', async () => {
    const pressBack = mockBackButton();
    await render(<Harness />);
    await fireEvent.press(screen.getByTestId('pill'));
    await act(() => {
      expect(pressBack()).toBe(true);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(screen.queryByTestId('menu')).toBeNull();
  });
});

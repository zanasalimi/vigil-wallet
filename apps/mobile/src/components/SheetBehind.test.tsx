import { act, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import { registerModal } from './modalOpen';
import { SheetBehind } from './SheetBehind';

const original = Platform.OS;
afterEach(() => {
  Platform.OS = original;
});

describe('SheetBehind', () => {
  it('draws its screen as it is on Android', async () => {
    Platform.OS = 'android';
    await render(
      <SheetBehind>
        <Text>Home</Text>
      </SheetBehind>,
    );
    expect(screen.getByText('Home')).toBeOnTheScreen();
  });

  it('draws its screen inside the moving frame on iOS', async () => {
    Platform.OS = 'ios';
    await render(
      <SheetBehind>
        <Text>Home</Text>
      </SheetBehind>,
    );
    expect(screen.getByText('Home')).toBeOnTheScreen();
  });

  it.each(['android', 'ios'] as const)(
    'hides the screen from screen readers while a sheet covers it on %s',
    async (os) => {
      Platform.OS = os;
      await render(
        <SheetBehind>
          <Text>Home</Text>
        </SheetBehind>,
      );
      const frame = screen.getByTestId('sheet-behind');
      expect(frame).toHaveProp('importantForAccessibility', 'auto');
      let leave: () => void = () => undefined;
      await act(() => {
        leave = registerModal();
      });
      expect(screen.getByTestId('sheet-behind', { includeHiddenElements: true })).toHaveProp(
        'importantForAccessibility',
        'no-hide-descendants',
      );
      await act(() => {
        leave();
      });
      expect(screen.getByTestId('sheet-behind')).toHaveProp('importantForAccessibility', 'auto');
    },
  );
});

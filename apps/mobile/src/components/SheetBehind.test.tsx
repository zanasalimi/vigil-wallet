import { render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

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
});

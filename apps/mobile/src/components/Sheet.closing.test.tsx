import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Sheet } from './Sheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// Reanimated finishes animations synchronously under test. Holding the slide out open lets
// the test look at what is on screen while the sheet is still leaving.
jest.mock('react-native-reanimated', () => {
  const actual =
    jest.requireActual<typeof import('react-native-reanimated')>('react-native-reanimated');
  const held: Record<string, unknown> = {
    withSpring: (to: number) => to,
    withTiming: (to: number) => to,
  };
  return new Proxy(actual, {
    get: (target, key) =>
      typeof key === 'string' && key in held ? held[key] : (Reflect.get(target, key) as unknown),
  });
});

const noop = () => undefined;

describe('Sheet while closing', () => {
  it('keeps the last title and content on screen instead of flashing empty', async () => {
    const view = await render(
      <Sheet visible title="Speed up" onDismiss={noop}>
        <Text>Gas options</Text>
      </Sheet>,
    );
    await view.rerender(
      <Sheet visible={false} title="" onDismiss={noop}>
        <Text>Replacement</Text>
      </Sheet>,
    );
    expect(screen.getByText('Speed up')).toBeOnTheScreen();
    expect(screen.getByText('Gas options')).toBeOnTheScreen();
    expect(screen.queryByText('Replacement')).toBeNull();
  });
});

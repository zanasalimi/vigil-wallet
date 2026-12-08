import { render, screen } from '@testing-library/react-native';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Redirect: ({ href }: { href: string }) => <Text>{`redirect to ${href}`}</Text> };
});

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const original = __DEV__;

function setDev(value: boolean) {
  Object.assign(globalThis, { __DEV__: value });
}

afterEach(() => {
  setDev(original);
  jest.resetModules();
});

describe('gallery route', () => {
  it('renders the gallery in development', async () => {
    setDev(true);
    const { default: GalleryRoute } =
      jest.requireActual<typeof import('../app/gallery')>('../app/gallery');
    await render(<GalleryRoute />);
    expect(screen.getByRole('header', { name: 'Button' })).toBeOnTheScreen();
  });

  it('redirects home and loads no gallery code in a release build', async () => {
    setDev(false);
    const { default: GalleryRoute } =
      jest.requireActual<typeof import('../app/gallery')>('../app/gallery');
    await render(<GalleryRoute />);
    expect(screen.getByText('redirect to /')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Button' })).toBeNull();
  });
});

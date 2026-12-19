import { render, screen } from '@testing-library/react-native';

import { LockFace } from './LockFace';

const mockNative = jest.fn<boolean, []>();

jest.mock('../../modules/signer/guardianEyes', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    nativeEyesAvailable: () => mockNative(),
    VigilGuardianEyes: ({
      mood,
      width,
      height,
      testID,
    }: {
      mood: string;
      width: number;
      height: number;
      testID: string;
    }) => (
      <View
        testID={`native-${testID}`}
        accessibilityValue={{ text: `${mood} ${String(width)}x${String(height)}` }}
      />
    ),
  };
});
jest.mock('../components/GuardianMark', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GuardianMark: ({ mood, testID }: { mood: string; testID: string }) => (
      <View testID={testID} accessibilityValue={{ text: mood }} />
    ),
  };
});

describe('LockFace', () => {
  it('draws the eyes natively when the signer can, and only there', async () => {
    mockNative.mockReturnValue(true);
    await render(<LockFace size="lg" mood="warn" testID="face" />);
    expect(screen.getByTestId('native-face')).toBeOnTheScreen();
    expect(screen.queryByTestId('face')).toBeNull();
  });

  it('gives the native eyes the size the page leaves for the face', async () => {
    mockNative.mockReturnValue(true);
    await render(<LockFace size="compact" mood="idle" testID="face" />);
    expect(screen.getByTestId('native-face')).toHaveProp('accessibilityValue', {
      text: 'idle 132x73',
    });
  });

  it('falls back to the app guardian without the signer, and only there', async () => {
    mockNative.mockReturnValue(false);
    await render(<LockFace size="lg" mood="sleep" testID="face" />);
    expect(screen.getByTestId('face')).toHaveProp('accessibilityValue', { text: 'sleep' });
    expect(screen.queryByTestId('native-face')).toBeNull();
  });
});

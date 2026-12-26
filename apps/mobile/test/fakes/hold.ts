import { fireEvent, screen } from '@testing-library/react-native';

// The control ignores a second action that lands sooner than this after the first.
const ACTION_GAP_MS = 1000;

/**
 * Completes a hold-to-confirm control through its two-step action, the path switch and voice
 * control take, so a test does not wait out the real hold.
 */
export async function confirmHold(testID: string): Promise<void> {
  const real = Date.now.bind(Date);
  let shift = 0;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => real() + shift);
  try {
    const control = screen.getByTestId(testID);
    await fireEvent(control, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    shift = ACTION_GAP_MS;
    await fireEvent(control, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  } finally {
    clock.mockRestore();
  }
}

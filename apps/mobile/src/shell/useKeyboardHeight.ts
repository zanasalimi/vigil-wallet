import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** How much of the screen the on-screen keyboard covers, or 0 when it is down. */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const opened = Keyboard.addListener(show, (event) => {
      setHeight(event.endCoordinates.height);
    });
    const closed = Keyboard.addListener(hide, () => {
      setHeight(0);
    });
    return () => {
      opened.remove();
      closed.remove();
    };
  }, []);
  return height;
}

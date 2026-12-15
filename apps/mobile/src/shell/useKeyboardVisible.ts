import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** Whether the on-screen keyboard is up, so a screen can drop decoration that would crowd the field. */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const opened = Keyboard.addListener(show, () => {
      setVisible(true);
    });
    const closed = Keyboard.addListener(hide, () => {
      setVisible(false);
    });
    return () => {
      opened.remove();
      closed.remove();
    };
  }, []);
  return visible;
}

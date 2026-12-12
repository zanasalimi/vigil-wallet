import { type RefObject, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, useWindowDimensions, type HostInstance } from 'react-native';

export type Politeness = 'polite' | 'assertive';

/** Speaks a message through the active screen reader. */
export function announce(message: string): void {
  AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Live-region props for a node whose text changes. Only Android honours them; iOS ignores
 * the prop, so `useAnnounceChange` covers it. Using both on one platform would read twice.
 */
export function liveRegion(politeness: Politeness = 'polite'): {
  accessibilityLiveRegion?: Politeness;
} {
  return Platform.OS === 'android' ? { accessibilityLiveRegion: politeness } : {};
}

/** iOS counterpart of `liveRegion`: speaks the message each time it changes to a new value. */
export function useAnnounceChange(message: string | null | undefined): void {
  useEffect(() => {
    if (Platform.OS !== 'ios' || message === null || message === undefined || message === '') {
      return;
    }
    announce(message);
  }, [message]);
}

/** Moves screen reader focus to a node, for example a new step's title. */
export function focusNode(node: HostInstance | null): void {
  if (node === null) return;
  AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
}

/** Moves screen reader focus to the referenced node whenever `key` changes, including mount. */
export function useFocusOnChange(ref: RefObject<HostInstance | null>, key: unknown): void {
  useEffect(() => {
    // Layout has to settle first, or iOS focuses the node's old position.
    const timer = setTimeout(() => {
      focusNode(ref.current);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [ref, key]);
}

/**
 * True when something other than a finger drives the screen: a screen reader or, on Android,
 * any accessibility service (Switch Access, Voice Access). React Native cannot report iOS
 * Switch Control, so iOS covers it through custom actions instead.
 */
export function useAssistiveTechnology(): boolean {
  const [screenReader, setScreenReader] = useState(false);
  const [service, setService] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => {
        if (active) setScreenReader(value);
      })
      .catch(() => undefined);
    const reader = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    let serviceSubscription: { remove: () => void } | null = null;
    if (Platform.OS === 'android') {
      AccessibilityInfo.isAccessibilityServiceEnabled()
        .then((value) => {
          if (active) setService(value);
        })
        .catch(() => undefined);
      serviceSubscription = AccessibilityInfo.addEventListener(
        'accessibilityServiceChanged',
        setService,
      );
    }
    return () => {
      active = false;
      reader.remove();
      serviceSubscription?.remove();
    };
  }, []);
  return screenReader || service;
}

/** Past this system font scale, fixed footers start to crowd out the content above them. */
export const largeTextScale = 1.3;

export function useLargeText(): boolean {
  return useWindowDimensions().fontScale > largeTextScale;
}

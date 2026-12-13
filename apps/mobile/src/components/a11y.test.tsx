import { render } from '@testing-library/react-native';
import { useRef } from 'react';
import { AccessibilityInfo, type HostInstance, Platform, Text, View } from 'react-native';

import { announce, liveRegion, useAnnounceChange, useFocusOnChange } from './a11y';

let spoken: jest.SpyInstance;
let focusSpy: jest.SpyInstance;

beforeEach(() => {
  spoken = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => undefined);
  spoken.mockClear();
  focusSpy = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => undefined);
  focusSpy.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function setPlatform(os: 'ios' | 'android') {
  jest.replaceProperty(Platform, 'OS', os);
}

function Announcer({ message }: { message: string | null }) {
  useAnnounceChange(message);
  return null;
}

describe('a11y helpers', () => {
  it('announces through the screen reader', () => {
    announce('Address copied');
    expect(spoken).toHaveBeenCalledWith('Address copied');
  });

  it('gives Android a live region and iOS none', () => {
    setPlatform('android');
    expect(liveRegion('assertive')).toEqual({ accessibilityLiveRegion: 'assertive' });
    setPlatform('ios');
    expect(liveRegion()).toEqual({});
  });

  it('announces changes on iOS, once per new value', async () => {
    setPlatform('ios');
    const view = await render(<Announcer message={null} />);
    expect(spoken).not.toHaveBeenCalled();
    await view.rerender(<Announcer message="Enter a valid address" />);
    await view.rerender(<Announcer message="Enter a valid address" />);
    expect(spoken).toHaveBeenCalledTimes(1);
    await view.rerender(<Announcer message="Not enough ETH" />);
    expect(spoken).toHaveBeenLastCalledWith('Not enough ETH');
  });

  it('leaves Android to its live region', async () => {
    setPlatform('android');
    await render(<Announcer message="Not enough ETH" />);
    expect(spoken).not.toHaveBeenCalled();
  });

  it('focuses the referenced node when the key changes', async () => {
    jest.useFakeTimers();
    function Title({ step }: { step: number }) {
      const ref = useRef<HostInstance>(null);
      useFocusOnChange(ref, step);
      return (
        <View ref={ref}>
          <Text>{step}</Text>
        </View>
      );
    }
    const view = await render(<Title step={1} />);
    jest.runAllTimers();
    const afterMount = focusSpy.mock.calls.length;
    expect(afterMount).toBe(1);
    await view.rerender(<Title step={2} />);
    jest.runAllTimers();
    expect(focusSpy).toHaveBeenCalledTimes(afterMount + 1);
  });
});

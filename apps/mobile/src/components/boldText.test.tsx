import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { fontFamilyFor } from '../theme/fonts';
import { AppText } from './AppText';
import { boldened } from './boldText';

describe('boldened', () => {
  it.each([
    ['400', '500'],
    ['500', '600'],
    ['600', '600'],
  ] as const)('%s becomes %s', (from, to) => {
    expect(boldened(from)).toBe(to);
  });

  it('only names weights that ship as font files', () => {
    expect(() => fontFamilyFor('Geist', boldened('500'))).not.toThrow();
  });
});

describe('Bold Text on iOS', () => {
  // The setting is read once and shared, so one mount walks through every state.
  it('steps text one weight heavier while the setting is on and follows it live', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    let notify: (value: boolean) => void = () => undefined;
    jest.spyOn(AccessibilityInfo, 'isBoldTextEnabled').mockResolvedValue(true);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, handler) => {
      if (name === 'boldTextChanged') notify = handler;
      return { remove: () => undefined };
    });
    await render(<AppText weight="400">Hello</AppText>);
    expect(await screen.findByText('Hello')).toHaveStyle({ fontFamily: 'Geist-Medium' });
    await act(() => {
      notify(false);
    });
    expect(screen.getByText('Hello')).toHaveStyle({ fontFamily: 'Geist-Regular' });
    await act(() => {
      notify(true);
    });
    expect(screen.getByText('Hello')).toHaveStyle({ fontFamily: 'Geist-Medium' });
    jest.restoreAllMocks();
  });
});

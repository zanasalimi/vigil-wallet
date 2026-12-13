import { render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { FocusedHeading } from './FocusedHeading';

let focus: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation();
  focus.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('FocusedHeading', () => {
  it('is a header holding the text', async () => {
    await render(<FocusedHeading variant="headline">Your vault</FocusedHeading>);
    expect(screen.getByRole('header')).toHaveTextContent('Your vault');
  });

  it('takes screen reader focus when it appears', async () => {
    await render(<FocusedHeading>Your vault</FocusedHeading>);
    jest.runAllTimers();
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  });

  it('takes focus again when the step changes its title', async () => {
    const { rerender } = await render(<FocusedHeading>Your vault</FocusedHeading>);
    jest.runAllTimers();
    focus.mockClear();
    await rerender(<FocusedHeading>Your approvals</FocusedHeading>);
    jest.runAllTimers();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('does not steal focus when it re-renders with the same title', async () => {
    const { rerender } = await render(<FocusedHeading>Your vault</FocusedHeading>);
    jest.runAllTimers();
    focus.mockClear();
    await rerender(<FocusedHeading>Your vault</FocusedHeading>);
    jest.runAllTimers();
    expect(focus).not.toHaveBeenCalled();
  });
});

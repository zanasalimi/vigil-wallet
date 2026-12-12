import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { haptic } from './haptics';
import { UnderlineTabs } from './UnderlineTabs';
import * as reduced from './useReducedMotion';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const tabs = [
  { key: 'tokens', label: 'Tokens' },
  { key: 'activity', label: 'Activity', testID: 'tab-activity' },
] as const;

describe('UnderlineTabs', () => {
  it('is a tab list whose chosen tab is selected', async () => {
    await render(
      <UnderlineTabs tabs={tabs} value="tokens" onChange={jest.fn()} label="Home view" />,
    );
    expect(screen.getByLabelText('Home view')).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'Tokens' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Activity' })).not.toBeSelected();
  });

  it('shows the chosen tab in primary text and the others quieter', async () => {
    await render(
      <UnderlineTabs tabs={tabs} value="activity" onChange={jest.fn()} label="Home view" />,
    );
    expect(screen.getByText('Activity')).toHaveStyle({ color: theme.color.text.primary });
    expect(screen.getByText('Tokens')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('changes tab with a selection haptic and keeps the test id', async () => {
    const onChange = jest.fn();
    await render(
      <UnderlineTabs tabs={tabs} value="tokens" onChange={onChange} label="Home view" />,
    );
    await fireEvent.press(screen.getByTestId('tab-activity'));
    expect(onChange).toHaveBeenCalledWith('activity');
    expect(haptic).toHaveBeenCalledWith('selection');
  });

  it('ignores a press on the chosen tab', async () => {
    const onChange = jest.fn();
    await render(
      <UnderlineTabs tabs={tabs} value="tokens" onChange={onChange} label="Home view" />,
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Tokens' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('has a bar under the tabs and still renders with reduced motion', async () => {
    jest.spyOn(reduced, 'useReducedMotion').mockReturnValue(true);
    await render(
      <UnderlineTabs tabs={tabs} value="activity" onChange={jest.fn()} label="Home view" />,
    );
    expect(screen.getByTestId('underline-bar')).toBeOnTheScreen();
  });

  it('gives each tab a platform-sized target', async () => {
    await render(
      <UnderlineTabs tabs={tabs} value="tokens" onChange={jest.fn()} label="Home view" />,
    );
    expect(screen.getByRole('tab', { name: 'Tokens' })).toHaveStyle({
      minHeight: theme.size['touch-min-ios'],
    });
  });
});

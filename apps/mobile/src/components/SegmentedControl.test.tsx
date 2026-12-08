import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { haptic } from './haptics';
import { SegmentedControl } from './SegmentedControl';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const options = [
  { key: 'tokens', label: 'Tokens' },
  { key: 'activity', label: 'Activity' },
] as const;

describe('SegmentedControl', () => {
  it('exposes a tab list with the selected tab marked', async () => {
    await render(
      <SegmentedControl
        options={options}
        value="activity"
        onChange={jest.fn()}
        label="Home sections"
      />,
    );
    expect(screen.getByLabelText('Home sections')).toHaveProp('accessibilityRole', 'tablist');
    expect(screen.getByRole('tab', { name: 'Activity' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Tokens' })).not.toBeSelected();
  });

  it('colours the selected label for contrast on the indicator', async () => {
    await render(
      <SegmentedControl options={options} value="tokens" onChange={jest.fn()} label="x" />,
    );
    expect(screen.getByText('Tokens')).toHaveStyle({ color: theme.color.action['on-primary'] });
    expect(screen.getByText('Activity')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('puts an option test id on its tab', async () => {
    await render(
      <SegmentedControl
        label="View"
        value="a"
        onChange={() => undefined}
        options={[
          { key: 'a', label: 'A' },
          { key: 'b', label: 'B', testID: 'tab-b' },
        ]}
      />,
    );
    expect(screen.getByTestId('tab-b')).toBeOnTheScreen();
  });

  it('reports a change with a selection haptic', async () => {
    const onChange = jest.fn();
    await render(
      <SegmentedControl options={options} value="tokens" onChange={onChange} label="x" />,
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Activity' }));
    expect(onChange).toHaveBeenCalledWith('activity');
    expect(haptic).toHaveBeenCalledWith('selection');
  });

  it('does nothing when the selected option is pressed again', async () => {
    const onChange = jest.fn();
    await render(
      <SegmentedControl options={options} value="tokens" onChange={onChange} label="x" />,
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Tokens' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

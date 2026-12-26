import { setReduceMotion } from '../motion/reduceMotion';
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

  it('shows a count chip and says it in the label, and nothing for zero', async () => {
    await render(
      <SegmentedControl
        options={[
          { key: 'tokens', label: 'Tokens', count: 0 },
          { key: 'activity', label: 'Activity', count: 3 },
        ]}
        value="tokens"
        onChange={jest.fn()}
        label="Home sections"
      />,
    );
    expect(screen.getByRole('tab', { name: 'Activity, 3' })).toBeOnTheScreen();
    expect(screen.getByTestId('activity-count')).toHaveTextContent('3');
    expect(screen.queryByTestId('tokens-count')).toBeNull();
  });

  it('colours the selected label for contrast on the indicator', async () => {
    await render(
      <SegmentedControl options={options} value="tokens" onChange={jest.fn()} label="x" />,
    );
    expect(screen.getByText('Tokens')).toHaveStyle({ color: theme.color.action['on-primary'] });
    expect(screen.getByText('Activity')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('draws the dark tone with a grey thumb and a white selected label', async () => {
    await render(
      <SegmentedControl
        options={options}
        value="tokens"
        onChange={jest.fn()}
        label="x"
        tone="dark"
      />,
    );
    expect(screen.getByTestId('segmented-indicator')).toHaveStyle({
      backgroundColor: theme.color.background['surface-4'],
    });
    expect(screen.getByText('Tokens')).toHaveStyle({ color: theme.color.text.primary });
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

describe('SegmentedControl scrub and reduced motion', () => {
  it('draws the thumb in place under reduced motion', async () => {
    setReduceMotion(true);
    await render(
      <SegmentedControl
        label="Range"
        value="b"
        onChange={jest.fn()}
        options={[
          { key: 'a', label: 'A' },
          { key: 'b', label: 'B' },
        ]}
      />,
    );
    expect(screen.getByTestId('segmented-indicator')).toBeOnTheScreen();
    setReduceMotion(false);
  });

  it('keeps long labels whole at 200% text', async () => {
    await render(
      <SegmentedControl
        label="Range"
        value="a"
        onChange={jest.fn()}
        options={[
          { key: 'a', label: 'A long label' },
          { key: 'b', label: 'Another long one' },
        ]}
      />,
    );
    expect(screen.getByText('A long label')).not.toHaveProp('numberOfLines', 1);
  });
});

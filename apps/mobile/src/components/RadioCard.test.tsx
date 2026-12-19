import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { RadioCard, radioCardStates, radioCardVariants } from './RadioCard';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('RadioCard', () => {
  it('shows a leading picture without changing what is read', async () => {
    await render(
      <RadioCard
        title="Main"
        subtitle="3 apps"
        leading={<Text testID="picture">face</Text>}
        selected={false}
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByTestId('picture', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('radio')).toHaveAccessibleName('Main, 3 apps');
  });

  it('lifts to surface-2 with a white outline when selected', async () => {
    await render(
      <RadioCard
        title="Fast"
        subtitle="Usually under a minute"
        value="0.00002 ETH"
        selected
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByRole('radio')).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
      borderColor: theme.color.action.primary,
    });
    expect(screen.getByRole('radio')).toBeChecked();
  });

  it('reads title, subtitle and value together for screen readers', async () => {
    await render(
      <RadioCard
        title="Fast"
        subtitle="Sub"
        value="0.1 ETH"
        selected={false}
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Fast, Sub, 0.1 ETH' })).not.toBeChecked();
  });

  it.each(radioCardStates)('%s state renders', async (state) => {
    await render(<RadioCard title="Fast" selected={false} onSelect={jest.fn()} state={state} />);
    expect(screen.getByRole('radio')).toBeOnTheScreen();
  });

  it('disabled state ignores presses', async () => {
    const onSelect = jest.fn();
    await render(<RadioCard title="Fast" selected={false} onSelect={onSelect} state="disabled" />);
    await fireEvent.press(screen.getByRole('radio'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('selects on press', async () => {
    const onSelect = jest.fn();
    await render(<RadioCard title="Fast" selected={false} onSelect={onSelect} />);
    await fireEvent.press(screen.getByRole('radio'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows a recommendation tag beside the title and reads it with the card', async () => {
    await render(
      <RadioCard title="Backup file" tag="Recommended" selected={false} onSelect={jest.fn()} />,
    );
    expect(screen.getByText('Recommended')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Backup file, Recommended' })).toBeOnTheScreen();
  });

  it('draws an icon tile when given an icon', async () => {
    await render(<RadioCard title="Words" icon="key" selected={false} onSelect={jest.fn()} />);
    expect(screen.getByTestId('radio-card-icon')).toBeOnTheScreen();
  });

  it('marks the choice with a filled dot, not by colour alone', async () => {
    const { rerender } = await render(
      <RadioCard title="Fast" selected={false} onSelect={jest.fn()} />,
    );
    expect(screen.queryByTestId('radio-card-dot')).toBeNull();
    await rerender(<RadioCard title="Fast" selected onSelect={jest.fn()} />);
    expect(screen.getByTestId('radio-card-dot')).toBeOnTheScreen();
  });

  it('draws no outline on an unselected card, so it is a filled plate', async () => {
    await render(<RadioCard title="Fast" selected={false} onSelect={jest.fn()} />);
    expect(screen.getByRole('radio')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
      borderColor: 'transparent',
    });
  });

  it.each(radioCardVariants)('%s variant renders', async (variant) => {
    await render(<RadioCard title="Fast" variant={variant} selected onSelect={jest.fn()} />);
    expect(screen.getByRole('radio')).toBeOnTheScreen();
  });

  it('compact trims the vertical padding to the kit option row', async () => {
    await render(
      <RadioCard title="Fast" variant="compact" selected={false} onSelect={jest.fn()} />,
    );
    expect(screen.getByRole('radio')).toHaveStyle({
      paddingVertical: theme.space['3.5'],
      paddingHorizontal: theme.space['4.5'],
    });
  });

  it('sets the subtitle at 13.5', async () => {
    await render(
      <RadioCard
        title="Fast"
        subtitle="About a minute"
        variant="choice"
        selected
        onSelect={jest.fn()}
      />,
    );
    expect(screen.getByText('About a minute')).toHaveStyle({
      fontSize: theme.typography.detail.fontSize,
    });
  });

  it('choice puts the radio first and marks the selection by fill alone', async () => {
    await render(
      <RadioCard title="Fast" variant="choice" selected onSelect={jest.fn()} testID="rc" />,
    );
    const card = screen.getByTestId('rc');
    expect(card).toHaveStyle({
      backgroundColor: theme.color.background['surface-2'],
      borderColor: 'transparent',
    });
    const first = card.children[0];
    expect(typeof first === 'object' && first.props['testID']).toBe('rc-radio');
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { RadioCard, radioCardStates } from './RadioCard';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('RadioCard', () => {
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
});

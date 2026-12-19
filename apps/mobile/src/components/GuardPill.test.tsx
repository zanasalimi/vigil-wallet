import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { GuardPill, guardPillTones, type GuardPillTone } from './GuardPill';

const background: Record<GuardPillTone, string> = {
  safe: theme.color.status['safe-bg'],
  warning: theme.color.status['warning-bg'],
  danger: theme.color.status['danger-bg'],
  neutral: theme.color.background['surface-2'],
  asleep: theme.color.background['surface-2'],
};

describe('GuardPill', () => {
  it.each(guardPillTones)('%s names its state in words', async (tone) => {
    await render(<GuardPill tone={tone} label="Protected" />);
    expect(screen.getByLabelText('Protected')).toHaveStyle({ backgroundColor: background[tone] });
    expect(screen.getByText('Protected')).toBeOnTheScreen();
  });

  it('sets the label at 13, as the kit pill does', async () => {
    await render(<GuardPill label="Protected" />);
    expect(screen.getByText('Protected')).toHaveStyle({
      fontSize: theme.typography.footnote.fontSize,
    });
  });

  it('defaults to safe', async () => {
    await render(<GuardPill label="Protected" />);
    expect(screen.getByTestId('guard-pill')).toHaveStyle({ backgroundColor: background.safe });
  });

  it('keeps the small guardian out of the reading order', async () => {
    await render(<GuardPill label="Protected" />);
    expect(screen.queryByLabelText("Vigil's guardian, smiling")).toBeNull();
  });

  it('is as tall as the pill token', async () => {
    await render(<GuardPill label="Protected" />);
    expect(screen.getByTestId('guard-pill')).toHaveStyle({ minHeight: theme.size['guard-pill'] });
  });

  it('can be described apart from its label, with the tone as a spoken value', async () => {
    await render(
      <GuardPill tone="danger" label="3 approvals" description="3 approvals, 1 risky" />,
    );
    const pill = screen.getByTestId('guard-pill');
    expect(pill).toHaveProp('accessibilityLabel', '3 approvals, 1 risky');
    expect(pill).toHaveProp('accessibilityValue', { text: 'Danger' });
    expect(screen.getByText('3 approvals')).toBeOnTheScreen();
  });
});

describe('GuardPill pressable', () => {
  it('is a plain label without onPress', async () => {
    await render(<GuardPill label="All clear" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('becomes a button that runs onPress', async () => {
    const onPress = jest.fn();
    await render(<GuardPill label="All clear" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'All clear' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

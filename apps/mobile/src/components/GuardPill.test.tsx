import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { GuardPill, guardPillTones, type GuardPillTone } from './GuardPill';

const background: Record<GuardPillTone, string> = {
  safe: theme.color.status['safe-bg'],
  warning: theme.color.status['warning-bg'],
  danger: theme.color.status['danger-bg'],
};

describe('GuardPill', () => {
  it.each(guardPillTones)('%s names its state in words', async (tone) => {
    await render(<GuardPill tone={tone} label="Protected" />);
    expect(screen.getByLabelText('Protected')).toHaveStyle({ backgroundColor: background[tone] });
    expect(screen.getByText('Protected')).toBeOnTheScreen();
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
    expect(screen.getByTestId('guard-pill')).toHaveStyle({ height: theme.size['guard-pill'] });
  });
});

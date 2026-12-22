import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { AlertCard, alertCardVariants, type AlertCardVariant } from './AlertCard';

const background: Record<AlertCardVariant, string> = {
  critical: theme.color.status['danger-bg'],
  warning: theme.color.background['surface-1'],
  acknowledged: theme.color.background['surface-1'],
  expected: theme.color.background['surface-1'],
};

const base = { title: 'Title here', body: 'Body here.', time: '2m' };

describe('AlertCard variants', () => {
  it.each(alertCardVariants)('%s shows title, body and time', async (variant) => {
    await render(<AlertCard variant={variant} {...base} />);
    expect(screen.getByText('Title here')).toBeOnTheScreen();
    expect(screen.getByText('Body here.')).toBeOnTheScreen();
    expect(screen.getByText('2m')).toBeOnTheScreen();
    expect(screen.getByTestId('alert-card')).toHaveStyle({ backgroundColor: background[variant] });
  });

  it.each(alertCardVariants)('%s names its level in words, not colour alone', async (variant) => {
    await render(<AlertCard variant={variant} {...base} />);
    const label = screen.getByRole('button').props['accessibilityLabel'] as string;
    expect(label).toContain('Title here');
    expect(label).toMatch(/Critical|Warning|Handled|Expected/);
  });

  it.each(['acknowledged', 'expected'] as const)(
    '%s dims only its icon, never the text',
    async (variant) => {
      await render(<AlertCard variant={variant} {...base} />);
      expect(screen.getByTestId('alert-card')).not.toHaveStyle({ opacity: 0.6 });
      expect(screen.getByText('Body here.')).toHaveStyle({ color: theme.color.text.secondary });
    },
  );

  it('reads the body once, as text, not again inside the button name', async () => {
    await render(<AlertCard variant="warning" {...base} />);
    expect(screen.getByRole('button').props['accessibilityLabel']).not.toContain('Body here.');
  });
});

describe('AlertCard actions', () => {
  it('opens the card and runs its single action separately', async () => {
    const onOpen = jest.fn();
    const onAction = jest.fn();
    await render(
      <AlertCard
        variant="critical"
        {...base}
        onOpen={onOpen}
        action={{ label: 'Revoke now', onPress: onAction }}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: /Title here/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Revoke now' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('opens from a tap on the words under the title, not only the header', async () => {
    const onOpen = jest.fn();
    await render(<AlertCard variant="warning" {...base} onOpen={onOpen} />);
    await fireEvent.press(screen.getByText('Body here.'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows a count when the same alert came back', async () => {
    await render(<AlertCard variant="warning" {...base} repeats={3} />);
    expect(screen.getByText('Seen 3 times')).toBeOnTheScreen();
  });

  it('shows no action on a handled card', async () => {
    await render(<AlertCard variant="expected" {...base} note="Expected until 8 Jan" />);
    expect(screen.getByText('Expected until 8 Jan')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Revoke now' })).toBeNull();
  });
});

describe('AlertCard note', () => {
  it('lets the note wrap instead of cutting it to a line', async () => {
    await render(
      <AlertCard variant="warning" {...base} note="My vault on Base Sepolia · 13 Dec, 21:50" />,
    );
    expect(
      screen.getByText('My vault on Base Sepolia · 13 Dec, 21:50').props['numberOfLines'],
    ).toBeUndefined();
  });
});

describe('AlertCard look', () => {
  it('writes a critical body in the danger text colour', async () => {
    await render(<AlertCard variant="critical" {...base} />);
    expect(screen.getByText('Body here.')).toHaveStyle({
      color: theme.color.status['danger-text'],
    });
  });

  it('puts the time in the tertiary colour', async () => {
    await render(<AlertCard variant="warning" {...base} />);
    expect(screen.getByText('2m')).toHaveStyle({ color: theme.color.text.tertiary });
  });

  it('lets a card name its own glyph', async () => {
    await render(<AlertCard variant="warning" icon="timer" {...base} />);
    expect(screen.getByRole('button')).toBeOnTheScreen();
  });
});

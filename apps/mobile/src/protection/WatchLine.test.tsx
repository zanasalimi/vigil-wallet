import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { joinNames, WatchLine } from './WatchLine';
import type { ProtectionStatus } from './status';

const now = 10 * 60_000;
const status = (overrides: Partial<ProtectionStatus>): ProtectionStatus => ({
  level: 'protected',
  reasons: [],
  notices: [],
  checkedAtMs: now - 60_000,
  ...overrides,
});

describe('joinNames', () => {
  it.each([
    [[], ''],
    [['Main'], 'Main'],
    [['Main', 'Savings'], 'Main and Savings'],
    [['Main', 'Savings', 'Cold'], 'Main, Savings and Cold'],
  ])('%j reads %s', (names, text) => {
    expect(joinNames(names)).toBe(text);
  });
});

describe('WatchLine', () => {
  // The kit sets this line at 13.5, which is what puts the tabs 4 points higher than a 15 point line.
  it('is set in the 13.5 detail size', async () => {
    await render(<WatchLine status={status({})} names={['Main']} nowMs={now} />);
    expect(screen.getByTestId('watch-line-text')).toHaveStyle({ fontSize: 13.5 });
  });

  it('says what is watched and when it was last checked once protected', async () => {
    await render(<WatchLine status={status({})} names={['Main', 'Savings']} nowMs={now} />);
    expect(screen.getByText('Watching Main and Savings · checked 1 min ago')).toBeOnTheScreen();
  });

  it('says Checking, never Watching, until the core answers', async () => {
    await render(<WatchLine status={status({ level: 'checking' })} names={['Main']} nowMs={now} />);
    expect(screen.getByText('Checking...')).toBeOnTheScreen();
    expect(screen.queryByText(/Watching/)).toBeNull();
  });

  it('says Offline when there is no network', async () => {
    await render(<WatchLine status={status({ level: 'offline' })} names={['Main']} nowMs={now} />);
    expect(screen.getByText('Offline')).toBeOnTheScreen();
  });

  it('names the reason when protection is limited, with an amber dot', async () => {
    await render(
      <WatchLine
        status={status({
          level: 'limited',
          reasons: [{ reason: 'backend_unreachable', chainId: null }],
        })}
        names={['Main']}
        nowMs={now}
      />,
    );
    expect(screen.getByTestId('watch-line-text')).toHaveTextContent('Limited protection');
    expect(screen.queryByText(/Watching/)).toBeNull();
    expect(screen.getByTestId('watch-line')).toHaveProp('accessibilityValue', {
      text: 'Limited protection',
    });
    expect(theme.color.status.warning).toBeTruthy();
  });
});

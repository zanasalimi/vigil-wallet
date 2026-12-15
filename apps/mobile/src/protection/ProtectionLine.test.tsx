import { render, screen } from '@testing-library/react-native';

import { ProtectionLine } from './ProtectionLine';
import type { ProtectionStatus } from './status';

const status = (overrides: Partial<ProtectionStatus>): ProtectionStatus => ({
  level: 'protected',
  reasons: [],
  notices: [],
  checkedAtMs: 1,
  ...overrides,
});

describe('ProtectionLine', () => {
  it('says Protected alone when nothing is wrong', async () => {
    await render(<ProtectionLine status={status({})} />);
    expect(screen.getByText('Protected')).toBeOnTheScreen();
    expect(screen.queryByTestId('protection-line-reason')).toBeNull();
  });

  it('adds the most severe reason, in words, when protection is limited', async () => {
    await render(
      <ProtectionLine
        status={status({
          level: 'limited',
          reasons: [
            { reason: 'chain_unreachable', chainId: 84532 },
            { reason: 'alerts_off', chainId: null },
          ],
        })}
      />,
    );
    expect(screen.getByText('Limited protection')).toBeOnTheScreen();
    expect(screen.getByTestId('protection-line-reason')).toHaveTextContent(
      "Can't reach Base Sepolia",
    );
  });

  it.each([
    ['checking', 'Checking...'],
    ['offline', 'Offline'],
  ] as const)('shows only the %s pill, with no reason', async (level, words) => {
    await render(<ProtectionLine status={status({ level })} />);
    expect(screen.getByText(words)).toBeOnTheScreen();
    expect(screen.queryByTestId('protection-line-reason')).toBeNull();
  });
});

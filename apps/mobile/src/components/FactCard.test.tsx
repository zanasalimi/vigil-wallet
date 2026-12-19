import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { monoFamily, monoScale } from '../theme/mono';
import { FactCard } from './FactCard';

describe('FactCard', () => {
  it('shows each label with its value', async () => {
    await render(
      <FactCard
        facts={[
          { label: 'App', value: 'app.uniswap.org' },
          { label: 'Network', value: 'Not one Vigil supports' },
        ]}
      />,
    );
    expect(screen.getByText('App')).toBeOnTheScreen();
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText('Network')).toBeOnTheScreen();
    expect(screen.getByText('Not one Vigil supports')).toBeOnTheScreen();
  });

  it('reads a row as one phrase', async () => {
    await render(<FactCard facts={[{ label: 'Token', value: 'Pepe (PEPE)' }]} />);
    expect(screen.getByLabelText('Token, Pepe (PEPE)')).toBeOnTheScreen();
  });

  it('draws the 24 radius surface card', async () => {
    await render(<FactCard facts={[{ label: 'a', value: 'b' }]} />);
    expect(screen.getByTestId('fact-card')).toHaveStyle({
      borderRadius: theme.radius.tile,
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('right-aligns the value', async () => {
    await render(<FactCard facts={[{ label: 'a', value: 'b' }]} />);
    expect(screen.getByText('b')).toHaveStyle({ textAlign: 'right' });
  });

  it('sets a code value in the system monospace at 92%', async () => {
    await render(
      <FactCard facts={[{ label: 'Asked to sign', value: '0x8a3f…be21', mono: true }]} />,
    );
    expect(screen.getByText('0x8a3f…be21')).toHaveStyle({
      fontVariant: ['tabular-nums'],
      fontFamily: monoFamily,
      fontSize: theme.typography.subhead.fontSize * monoScale,
    });
  });
});

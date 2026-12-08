import { render, screen } from '@testing-library/react-native';

import { VerificationScreen } from './VerificationScreen';
import type { Check } from './checks';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

const checks: Check[] = [
  { name: 'Valid response', outcome: { kind: 'accepted' } },
  { name: 'Expired', outcome: { kind: 'rejected', reason: 'Expired' } },
];

describe('VerificationScreen', () => {
  it('lists every check with a text result, not colour alone', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} />);
    expect(screen.getByRole('header', { name: 'Signed response checks' })).toBeOnTheScreen();
    expect(screen.getByText('Valid response')).toBeOnTheScreen();
    expect(screen.getByText('Accepted')).toBeOnTheScreen();
    expect(screen.getByText('Expired')).toBeOnTheScreen();
    expect(screen.getByText('Rejected: Expired')).toBeOnTheScreen();
  });

  it('gives each row one accessible label', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} />);
    expect(screen.getByLabelText('Valid response, accepted')).toBeOnTheScreen();
    expect(screen.getByLabelText('Expired, rejected: Expired')).toBeOnTheScreen();
  });

  it('summarises how many responses were accepted', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} />);
    expect(screen.getByText('1 of 2 accepted by the Rust verifier')).toBeOnTheScreen();
  });

  it('explains when the build has no development fixtures', async () => {
    await render(<VerificationScreen state={{ kind: 'unavailable' }} />);
    expect(
      screen.getByText(
        'Development fixtures are not part of this build, so there is nothing to verify.',
      ),
    ).toBeOnTheScreen();
  });

  it('shows an empty state when there are no fixtures', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks: [] }} />);
    expect(screen.getByText('No fixtures were returned.')).toBeOnTheScreen();
  });
});

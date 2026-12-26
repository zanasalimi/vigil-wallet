import { fireEvent, render, screen } from '@testing-library/react-native';

import { VerificationScreen } from './VerificationScreen';
import type { Check } from './checks';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const checks: Check[] = [
  { name: 'Valid response', outcome: { kind: 'accepted' } },
  { name: 'Tampered body', outcome: { kind: 'rejected', reason: 'BadSignature' } },
  { name: 'Expired', outcome: { kind: 'rejected', reason: 'Expired' } },
];

describe('VerificationScreen', () => {
  it('has the standard back control, so there is a way out on iOS', async () => {
    const onBack = jest.fn();
    await render(<VerificationScreen state={{ kind: 'unavailable' }} onBack={onBack} />);
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('lists every check with its reason in words and a text result, not colour alone', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} onBack={jest.fn()} />);
    expect(screen.getByRole('header', { name: 'Signed response checks' })).toBeOnTheScreen();
    expect(screen.getByText('Valid response')).toBeOnTheScreen();
    expect(screen.getByText('Signed by the pinned key')).toBeOnTheScreen();
    expect(screen.getByText('Accepted')).toBeOnTheScreen();
    expect(screen.getByText('Tampered body')).toBeOnTheScreen();
    expect(screen.getByText('Bad signature')).toBeOnTheScreen();
    expect(screen.getAllByText('Rejected')).toHaveLength(2);
  });

  it('does not repeat a reason that is the name', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} onBack={jest.fn()} />);
    expect(screen.getAllByText('Expired')).toHaveLength(1);
  });

  it('gives each row one accessible label', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} onBack={jest.fn()} />);
    expect(
      screen.getByLabelText('Valid response, Signed by the pinned key, Accepted'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Tampered body, Bad signature, Rejected')).toBeOnTheScreen();
    expect(screen.getByLabelText('Expired, Rejected')).toBeOnTheScreen();
  });

  it('says in the top note how many were accepted and why the rest were not', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks }} onBack={jest.fn()} />);
    expect(
      screen.getByText(
        '1 of 3 accepted by the Rust verifier. The other two are built to fail, and each is turned away for its own reason.',
      ),
    ).toBeOnTheScreen();
  });

  it('explains when the build has no development fixtures, with no list and no note', async () => {
    await render(<VerificationScreen state={{ kind: 'unavailable' }} onBack={jest.fn()} />);
    expect(
      screen.getByText(
        'Development fixtures are not part of this build, so there is nothing to verify.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/accepted by the Rust verifier/)).toBeNull();
  });

  it('shows an empty state when there are no fixtures', async () => {
    await render(<VerificationScreen state={{ kind: 'ready', checks: [] }} onBack={jest.fn()} />);
    expect(screen.getByText('No fixtures were returned.')).toBeOnTheScreen();
  });
});

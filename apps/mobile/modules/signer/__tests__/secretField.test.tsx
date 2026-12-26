// The password field's only channel to JavaScript is its events. These tests pin what may
// travel on it: an outcome, a wait and a migration flag, and on some steps whether the field is
// empty. Characters and length never do, whatever the native side sends.
import { render } from '@testing-library/react-native';

import {
  parseSecretOutcome,
  parseSecretState,
  parseSubmitting,
  VigilSecretField,
} from '../secretField';

describe('parseSecretOutcome', () => {
  it.each(['wrong', 'weak', 'mismatch', 'different_required', 'done', 'cancelled', 'failed'])(
    'passes %s through with nothing else',
    (outcome) => {
      expect(parseSecretOutcome({ outcome })).toEqual({ outcome });
    },
  );

  it('keeps the wait of a lock-out', () => {
    expect(parseSecretOutcome({ outcome: 'locked_out', remainingMs: 30_000 })).toEqual({
      outcome: 'locked_out',
      remainingMs: 30_000,
    });
  });

  it('keeps whether an unlock must be followed by setting a password', () => {
    expect(parseSecretOutcome({ outcome: 'unlocked', mustSetPassword: true })).toEqual({
      outcome: 'unlocked',
      mustSetPassword: true,
    });
    expect(parseSecretOutcome({ outcome: 'unlocked', mustSetPassword: false })).toEqual({
      outcome: 'unlocked',
      mustSetPassword: false,
    });
  });

  it('drops anything else the event carries, such as a length or text', () => {
    expect(parseSecretOutcome({ outcome: 'wrong', length: 9, text: 'hunter2' })).toEqual({
      outcome: 'wrong',
    });
    expect(
      parseSecretOutcome({ outcome: 'unlocked', mustSetPassword: false, characters: 12 }),
    ).toEqual({ outcome: 'unlocked', mustSetPassword: false });
  });

  it('reads an unknown or malformed event as a failure', () => {
    expect(parseSecretOutcome({ outcome: 'opened' })).toEqual({ outcome: 'failed' });
    expect(parseSecretOutcome(null)).toEqual({ outcome: 'failed' });
    expect(parseSecretOutcome({ outcome: 'locked_out', remainingMs: -1 })).toEqual({
      outcome: 'failed',
    });
    expect(parseSecretOutcome({ outcome: 'locked_out', remainingMs: '30' })).toEqual({
      outcome: 'failed',
    });
    expect(parseSecretOutcome({ outcome: 'unlocked' })).toEqual({ outcome: 'failed' });
  });
});

describe('parseSecretState', () => {
  it('passes only whether the field is empty', () => {
    expect(parseSecretState({ empty: true, length: 3 })).toEqual({ empty: true });
    expect(parseSecretState({ empty: false })).toEqual({ empty: false });
    expect(parseSecretState({ empty: false, score: 3 })).toEqual({ empty: false, score: 3 });
  });

  it('reads a malformed state as empty, which keeps Next off', () => {
    expect(parseSecretState({ empty: 'no' })).toEqual({ empty: true });
    expect(parseSecretState({ empty: false, score: 9 })).toEqual({ empty: false });
    expect(parseSecretState({ empty: false, score: 1.5 })).toEqual({ empty: false });
    expect(parseSecretState({ empty: false, score: 'high' })).toEqual({ empty: false });
    expect(parseSecretState(undefined)).toEqual({ empty: true });
  });
});

describe('parseSubmitting', () => {
  it('reads only whether a submit is running, never what was submitted', () => {
    expect(parseSubmitting({ submitting: true, length: 4 })).toBe(true);
    expect(parseSubmitting({ submitting: false })).toBe(false);
  });

  it('reads anything malformed as not running, so a spinner cannot stick', () => {
    expect(parseSubmitting({ submitting: 'yes' })).toBe(false);
    expect(parseSubmitting(null)).toBe(false);
  });
});

describe('VigilSecretField', () => {
  it('takes the confirm purpose and the erase label', async () => {
    const screen = await render(<VigilSecretField purpose="confirm" submitLabel="erase" />);
    expect(screen.toJSON()).toBeNull();
  });

  it('takes the repeat flag for a password asked twice in one field', async () => {
    const screen = await render(
      <VigilSecretField purpose="change" submitLabel="continue" repeat />,
    );
    expect(screen.toJSON()).toBeNull();
  });

  it('takes the replace purpose with the change label, for the current password and a new pair', async () => {
    const screen = await render(<VigilSecretField purpose="replace" submitLabel="change" />);
    expect(screen.toJSON()).toBeNull();
  });

  it('takes the different rule and the second-password placeholder', async () => {
    const screen = await render(
      <VigilSecretField
        purpose="second"
        submitLabel="second"
        repeat
        different
        placeholder="second"
      />,
    );
    expect(screen.toJSON()).toBeNull();
  });

  it('renders nothing in a build without the native signer', async () => {
    const onResult = jest.fn();
    const screen = await render(
      <VigilSecretField purpose="unlock" submitLabel="unlock" onResult={onResult} />,
    );
    expect(screen.toJSON()).toBeNull();
    expect(onResult).not.toHaveBeenCalled();
  });
});

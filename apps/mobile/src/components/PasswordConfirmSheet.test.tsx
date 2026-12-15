import { act, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { PasswordConfirmSheet } from './PasswordConfirmSheet';

jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));
jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const props = () => ({
  visible: true,
  title: 'Turn off biometrics?',
  body: 'Enter your password to turn it off.',
  wrong: "That password isn't right.",
  failed: "Couldn't check it. Try again.",
  onConfirmed: jest.fn(),
  onDismiss: jest.fn(),
});

beforeEach(() => {
  secretFieldHarness.reset();
});

describe('PasswordConfirmSheet', () => {
  it('asks in the native field and says why', async () => {
    await render(<PasswordConfirmSheet {...props()} />);
    expect(screen.getByText('Enter your password to turn it off.')).toBeOnTheScreen();
    expect(secretFieldHarness.latest().purpose).toBe('unlock');
  });

  it('confirms only when the native field accepts the password', async () => {
    const p = props();
    await render(<PasswordConfirmSheet {...p} />);
    await act(() => {
      secretFieldHarness.emit({ outcome: 'unlocked', mustSetPassword: false });
    });
    expect(p.onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('shows a wrong password in words and does not confirm', async () => {
    const p = props();
    await render(<PasswordConfirmSheet {...p} />);
    await act(() => {
      secretFieldHarness.emit({ outcome: 'wrong' });
    });
    expect(screen.getByText("That password isn't right.")).toBeOnTheScreen();
    expect(p.onConfirmed).not.toHaveBeenCalled();
  });

  it('closes when the native field is cancelled and says so on any other failure', async () => {
    const p = props();
    await render(<PasswordConfirmSheet {...p} />);
    await act(() => {
      secretFieldHarness.emit({ outcome: 'failed' });
    });
    expect(screen.getByText("Couldn't check it. Try again.")).toBeOnTheScreen();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'cancelled' });
    });
    expect(p.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders nothing while hidden', async () => {
    await render(<PasswordConfirmSheet {...props()} visible={false} />);
    expect(screen.queryByText('Enter your password to turn it off.')).toBeNull();
  });
});

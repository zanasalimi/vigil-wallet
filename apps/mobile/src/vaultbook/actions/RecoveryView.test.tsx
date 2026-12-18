import { fireEvent, render, screen, within } from '@testing-library/react-native';

import type { RecoveryCandidate } from '../service';
import { RecoveryView, type RecoveryViewProps } from './RecoveryView';

const candidates: RecoveryCandidate[] = [
  { id: 'a', role: 'owner', name: 'Savings', network: 'Base Sepolia' },
  { id: 'b', role: 'guardian', name: "Ana's vault", network: 'Base Sepolia' },
];

async function setup(overrides: Partial<RecoveryViewProps> = {}) {
  const props: RecoveryViewProps = {
    stage: { kind: 'list', candidates, verifying: null, verified: [] },
    phase: 'idle',
    onVerify: jest.fn(),
    onNotMine: jest.fn(),
    onChooseRemove: jest.fn(),
    onDone: jest.fn(),
    onLater: jest.fn(),
    onRetry: jest.fn(),
    onKeepWaiting: jest.fn(),
    onSkip: jest.fn(),
    ...overrides,
  };
  const view = await render(<RecoveryView {...props} />);
  return { props, ...view };
}

describe('RecoveryView', () => {
  it('lists own and guarded vaults with their role in words', async () => {
    await setup();
    expect(screen.getByText('Check your vaults')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'Vigil found these on the network from your recovery phrase. Verify each one before you rely on it.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByText("Ana's vault")).toBeOnTheScreen();
    expect(screen.getByText('Owner')).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
  });

  it('verifies one vault and dismisses another', async () => {
    const { props } = await setup();
    await fireEvent.press(within(screen.getByTestId('candidate-a')).getByText('Verify'));
    expect(props.onVerify).toHaveBeenCalledWith('a');
    await fireEvent.press(within(screen.getByTestId('candidate-b')).getByText('Not mine'));
    expect(props.onNotMine).toHaveBeenCalledWith('b');
  });

  it('shows the confirmation window is open and disables the others', async () => {
    await setup({ stage: { kind: 'list', candidates, verifying: 'a', verified: [] } });
    expect(screen.getByText('Checking with the network...')).toBeOnTheScreen();
    for (const button of screen.getAllByRole('button', { name: 'Verify' })) {
      expect(button).toBeDisabled();
    }
  });

  it('marks a confirmed vault in words', async () => {
    await setup({ stage: { kind: 'list', candidates, verifying: null, verified: ['a'] } });
    expect(screen.getByText('Confirmed')).toBeOnTheScreen();
    expect(screen.getAllByText('Verify')).toHaveLength(1);
  });

  it('finishes with Done', async () => {
    const { props } = await setup();
    await fireEvent.press(screen.getByText('Done'));
    expect(props.onDone).toHaveBeenCalled();
  });

  it('skips itself when nothing was found', async () => {
    const { props } = await setup({
      stage: { kind: 'list', candidates: [], verifying: null, verified: [] },
    });
    expect(props.onSkip).toHaveBeenCalled();
  });

  it('looks around with the guardian and one check row that is still running', async () => {
    await setup({ stage: { kind: 'looking' }, phase: 'quick' });
    expect(screen.getByText('Looking around')).toBeOnTheScreen();
    expect(screen.getByTestId('recovery-looking-row')).toHaveAccessibilityValue({
      text: 'Checking',
    });
  });

  it('looks with words and then offers Keep waiting and Later', async () => {
    const { props, rerender } = await setup({ stage: { kind: 'looking' }, phase: 'explain' });
    expect(screen.getByText('Looking for your vaults...')).toBeOnTheScreen();
    await rerender(<RecoveryView {...props} stage={{ kind: 'looking' }} phase="stuck" />);
    await fireEvent.press(screen.getByText('Keep waiting'));
    expect(props.onKeepWaiting).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Later'));
    expect(props.onLater).toHaveBeenCalled();
  });

  it('says the network check failed and can be retried or left', async () => {
    const { props } = await setup({ stage: { kind: 'error' } });
    expect(
      screen.getByText("Couldn't check the network. You can do this later from Vaults."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Later'));
    expect(props.onLater).toHaveBeenCalled();
  });

  it('explains being offline', async () => {
    await setup({ stage: { kind: 'offline' } });
    expect(screen.getByText("Can't check right now")).toBeOnTheScreen();
  });
});

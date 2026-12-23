import { fireEvent, render, screen } from '@testing-library/react-native';

import { VaultSetupView, type VaultSetupViewProps } from './VaultSetupView';

async function setup(overrides: Partial<VaultSetupViewProps> = {}) {
  const props: VaultSetupViewProps = {
    stage: { kind: 'form' },
    prerequisites: { backedUp: true, feeShortfall: 0n, owner: null },
    symbol: 'ETH',
    decimals: 18,
    offline: false,
    phase: 'idle',
    onCreate: jest.fn(),
    onBackUp: jest.fn(),
    onReceive: jest.fn(),
    onRetry: jest.fn(),
    onRecheck: jest.fn(),
    onContinue: jest.fn(),
    onKeepWaiting: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  const view = await render(<VaultSetupView {...props} />);
  return { props, ...view };
}

describe('VaultSetupView', () => {
  describe('form', () => {
    it('offers both waiting times and says why they wait', async () => {
      await setup();
      expect(screen.getByText('24 hours')).toBeOnTheScreen();
      expect(screen.getByText('48 hours')).toBeOnTheScreen();
      expect(
        screen.getByText('A withdrawal waits this long, so your guardian can stop it.'),
      ).toBeOnTheScreen();
    });

    it('spells the wait the same way on both cards as everywhere else', async () => {
      await setup();
      expect(screen.getByText('A withdrawal takes 24 hours')).toBeOnTheScreen();
      expect(screen.getByText('A withdrawal takes 48 hours')).toBeOnTheScreen();
    });

    it('creates with the chosen name and waiting time', async () => {
      const { props } = await setup();
      await fireEvent.changeText(screen.getByLabelText('Vault name'), 'Savings');
      await fireEvent.press(screen.getByText('24 hours'));
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).toHaveBeenCalledWith({ name: 'Savings', hours: 24 });
    });

    it('defaults to 48 hours and the first free name', async () => {
      const { props } = await setup();
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).toHaveBeenCalledWith({ name: '', hours: 48 });
    });

    it('lists the prerequisites with a word beside each check', async () => {
      await setup();
      expect(screen.getByText('Wallet backed up')).toBeOnTheScreen();
      expect(screen.getByText('Enough for the fee')).toBeOnTheScreen();
    });

    it('disables Create until a backup exists and names what is missing', async () => {
      const { props } = await setup({
        prerequisites: { backedUp: false, feeShortfall: 0n, owner: null },
      });
      expect(screen.getByText('Needs: Back up first')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('Back up now'));
      expect(props.onBackUp).toHaveBeenCalledTimes(1);
    });

    it('asks for the fee money and offers Receive', async () => {
      const { props } = await setup({
        prerequisites: { backedUp: true, feeShortfall: 25n * 10n ** 14n, owner: null },
      });
      expect(screen.getByText('Add 0.0025 ETH for fees')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Receive'));
      expect(props.onReceive).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).not.toHaveBeenCalled();
    });

    it('shows a long fee shortfall as a short amount, rounded up', async () => {
      await setup({
        prerequisites: { backedUp: true, feeShortfall: 477_678_784_000_090n, owner: null },
      });
      expect(screen.getByText('Add 0.0004777 ETH for fees')).toBeOnTheScreen();
    });

    it('says the fee could not be checked, not "Not yet", and offers to check again', async () => {
      const { props } = await setup({
        prerequisites: { backedUp: true, feeShortfall: null, owner: null },
      });
      expect(screen.getByText("Couldn't check your balance for the fee.")).toBeOnTheScreen();
      expect(screen.queryByText(/for fees/)).toBeNull();
      expect(screen.getByText("Couldn't check")).toBeOnTheScreen();
      expect(screen.getByText('Needs: a fee check')).toBeOnTheScreen();
      expect(screen.queryByText('Not yet')).toBeNull();
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('Check again'));
      expect(props.onRecheck).toHaveBeenCalledTimes(1);
    });

    it('stays disabled while the prerequisites load', async () => {
      const { props } = await setup({ prerequisites: null });
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).not.toHaveBeenCalled();
    });

    it('says to connect when offline', async () => {
      const { props } = await setup({ offline: true });
      expect(screen.getByText('Connect to the internet to set up a vault.')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Create vault'));
      expect(props.onCreate).not.toHaveBeenCalled();
    });
  });

  describe('working', () => {
    it('marks the current step in the list', async () => {
      await setup({ stage: { kind: 'working', step: 'creating' }, phase: 'working' });
      expect(screen.getByText('Creating your vault')).toBeOnTheScreen();
      expect(screen.getByText('Confirming on the network')).toBeOnTheScreen();
    });

    it('says what it is doing after 2 s', async () => {
      await setup({ stage: { kind: 'working', step: 'creating' }, phase: 'explain' });
      expect(screen.getByText('Creating your vault...')).toBeOnTheScreen();
    });

    it('says the network step while confirming', async () => {
      await setup({ stage: { kind: 'working', step: 'confirming' }, phase: 'explain' });
      expect(screen.getByText('Confirming on the network...')).toBeOnTheScreen();
    });

    it('offers Keep waiting and no cancel once it is sent', async () => {
      const { props } = await setup({
        stage: { kind: 'working', step: 'confirming' },
        phase: 'stuck',
      });
      expect(screen.getByText('Nothing is lost if you leave.')).toBeOnTheScreen();
      expect(screen.queryByText('Cancel')).toBeNull();
      await fireEvent.press(screen.getByText('Keep waiting'));
      expect(props.onKeepWaiting).toHaveBeenCalledTimes(1);
    });
  });

  it('retries after a failure and says nothing was lost', async () => {
    const { props } = await setup({ stage: { kind: 'failed' } });
    expect(screen.getByText("Couldn't finish. Nothing was lost. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('warns not to send funds to a vault that does not match', async () => {
    await setup({ stage: { kind: 'mismatch' } });
    expect(
      screen.getByText("This vault doesn't match what was set up. Don't send funds to it."),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Create vault')).toBeNull();
  });

  it('continues a setup that was not finished', async () => {
    const { props } = await setup({ stage: { kind: 'unfinished' } });
    expect(screen.getByText("Setup wasn't finished")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Continue setup'));
    expect(props.onContinue).toHaveBeenCalledTimes(1);
  });
});

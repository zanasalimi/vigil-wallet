import { fireEvent, render, screen } from '@testing-library/react-native';

import { MoveView } from './MoveView';

async function setup() {
  const props = { vaultName: 'Savings', onErase: jest.fn(), onBack: jest.fn() };
  await render(<MoveView {...props} />);
  return props;
}

describe('MoveView', () => {
  it('names the vault and the three steps', async () => {
    await setup();
    expect(screen.getByText('Move Savings to a new phone')).toBeOnTheScreen();
    expect(screen.getByText('Restore your wallet')).toBeOnTheScreen();
    expect(screen.getByText('Check the vault is there')).toBeOnTheScreen();
    expect(screen.getByText('Erase this wallet here')).toBeOnTheScreen();
  });

  it('warns that the recovery words are never asked for elsewhere', async () => {
    await setup();
    expect(screen.getByText('Only for your own new phone')).toBeOnTheScreen();
  });

  it('goes to erase only from its own button', async () => {
    const { onErase } = await setup();
    expect(onErase).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Erase this wallet'));
    expect(onErase).toHaveBeenCalledTimes(1);
  });

  it('goes back', async () => {
    const { onBack } = await setup();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

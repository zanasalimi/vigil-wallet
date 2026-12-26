import { fireEvent, render, screen } from '@testing-library/react-native';

import { MoveView } from './MoveView';

const locator = { text: 'vigil-vault:1:84532:0xabc:1:K7Q4M2XD', code: 'K7Q4 M2XD', expiresAt: 1 };

async function setup(overrides: Partial<Parameters<typeof MoveView>[0]> = {}) {
  const props = {
    vaultName: 'Savings',
    locator,
    secondsLeft: 600,
    copied: false,
    onCopy: jest.fn(),
    onNewCode: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  };
  await render(<MoveView {...props} />);
  return props;
}

describe('MoveView', () => {
  it('names the vault and shows the code and its life', async () => {
    await setup();
    expect(screen.getByText('Move Savings to a new phone')).toBeOnTheScreen();
    expect(screen.getByText('K7Q4')).toBeOnTheScreen();
    expect(screen.getByText('M2XD')).toBeOnTheScreen();
    expect(screen.getByText('Expires in')).toBeOnTheScreen();
    expect(screen.getByLabelText('10:00')).toBeOnTheScreen();
  });

  it('warns that the code is only for the person own phone', async () => {
    await setup();
    expect(screen.getByText('Only for your own new phone')).toBeOnTheScreen();
  });

  it('copies the code text, never anything else', async () => {
    const { onCopy } = await setup();
    await fireEvent.press(screen.getByText('Copy code'));
    expect(onCopy).toHaveBeenCalledWith(locator.text);
  });

  it('keeps New code asleep until the code expires', async () => {
    const { onNewCode } = await setup();
    await fireEvent.press(screen.getByText('New code'));
    expect(onNewCode).not.toHaveBeenCalled();
  });

  it('dims an expired code, says so and wakes New code', async () => {
    const { onNewCode, onCopy } = await setup({ secondsLeft: 0 });
    expect(screen.getByText('This code expired')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Copy code'));
    expect(onCopy).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('New code'));
    expect(onNewCode).toHaveBeenCalledTimes(1);
  });

  it('shows the code as made while it is being made', async () => {
    await setup({ locator: null });
    expect(screen.getByTestId('move-loading')).toBeOnTheScreen();
  });

  it('goes back', async () => {
    const { onBack } = await setup();
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { PasteCodeScreen, type PasteCodeScreenProps } from './PasteCodeScreen';

async function show(extra: Partial<PasteCodeScreenProps> = {}) {
  const props = {
    value: '',
    state: 'idle',
    onChangeText: jest.fn(),
    onPaste: jest.fn(),
    onContinue: jest.fn(),
    onBack: jest.fn(),
    ...extra,
  } satisfies PasteCodeScreenProps;
  return render(<PasteCodeScreen {...props} />).then(() => ({ props }));
}

describe('PasteCodeScreen', () => {
  it('says what can be pasted and that the check is automatic', async () => {
    await show();
    expect(screen.getByText('Paste instead')).toBeOnTheScreen();
    expect(
      screen.getByText('Paste an address, a payment link or a WalletConnect code.'),
    ).toBeOnTheScreen();
    expect(screen.getByPlaceholderText('Address, name or code')).toBeOnTheScreen();
    expect(screen.getByText('Vigil checks it as soon as you paste')).toBeOnTheScreen();
  });

  it('keeps Continue off until the text is usable', async () => {
    const { props } = await show();
    await fireEvent.press(screen.getByTestId('paste-continue'));
    expect(props.onContinue).not.toHaveBeenCalled();
  });

  it('continues when the text is usable', async () => {
    const { props } = await show({ value: '0xabc', state: 'ready' });
    await fireEvent.press(screen.getByTestId('paste-continue'));
    expect(props.onContinue).toHaveBeenCalledTimes(1);
  });

  it('says so in words, with an icon, when the text is not usable', async () => {
    await show({ value: 'hello', state: 'invalid' });
    expect(screen.getByText("That's not an address or a name")).toBeOnTheScreen();
    expect(screen.queryByText('Vigil checks it as soon as you paste')).toBeNull();
  });

  it('pastes from the field button and goes back from the bar', async () => {
    const { props } = await show();
    await fireEvent.press(screen.getByLabelText('Paste'));
    expect(props.onPaste).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });
});

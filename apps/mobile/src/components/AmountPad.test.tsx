import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { AmountPad, fitScale } from './AmountPad';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));
jest.mock('./useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

function setup(props: Partial<React.ComponentProps<typeof AmountPad>> = {}) {
  const onChange = jest.fn();
  const onPreset = jest.fn();
  const view = (
    <AmountPad
      value=""
      onChange={onChange}
      onPreset={onPreset}
      decimals={18}
      symbol="ETH"
      {...props}
    />
  );
  return { onChange, onPreset, view };
}

describe('fitScale', () => {
  it('follows the kit count when the digits fit the room', () => {
    expect(fitScale(6, 200, 300)).toBe(1);
    expect(fitScale(12, 300, 300)).toBeCloseTo(8 / 13);
  });

  it('shrinks further when the digits are wider than the room', () => {
    expect(fitScale(12, 900, 300)).toBeCloseTo(1 / 3);
  });

  it('falls back to the count before the line has been measured', () => {
    expect(fitScale(12, 0, 0)).toBeCloseTo(8 / 13);
  });
});

describe('AmountPad', () => {
  it('keeps a long number on one line', async () => {
    await render(setup({ value: '0.012027540978246458' }).view);
    expect(screen.getByTestId('amount-value')).toHaveProp('numberOfLines', 1);
  });

  it('turns the quick amounts off without turning the keys off', async () => {
    const { view, onPreset, onChange } = setup({ value: '1', presetsDisabled: true });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(onPreset).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '2' }));
    expect(onChange).toHaveBeenCalledWith('12');
  });

  beforeEach(() => {
    jest.mocked(haptic).mockClear();
  });

  it('shows a dim zero before anything is typed', async () => {
    await render(setup().view);
    expect(screen.getByTestId('amount-value')).toHaveTextContent('0 ETH');
    expect(screen.getByTestId('amount-value')).toHaveAccessibilityValue({ text: 'Amount, empty' });
  });

  it('shows what was typed with the unit last and separators', async () => {
    await render(setup({ value: '1234.5' }).view);
    expect(screen.getByTestId('amount-value')).toHaveTextContent('1,234.5 ETH');
    expect(screen.getByTestId('amount-value')).toHaveAccessibilityValue({
      text: 'Amount, 1,234.5 ETH',
    });
  });

  it('types a digit through the pad and ticks', async () => {
    const { view, onChange } = setup({ value: '1' });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: '2' }));
    expect(onChange).toHaveBeenCalledWith('12');
    expect(haptic).toHaveBeenCalledWith('selection');
  });

  it('deletes with the delete key', async () => {
    const { view, onChange } = setup({ value: '12' });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(onChange).toHaveBeenCalledWith('1');
  });

  it('rejects a key that does nothing, with the error haptic and no change', async () => {
    const { view, onChange } = setup({ value: '1.5' });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Decimal point' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(haptic).toHaveBeenCalledWith('error');
  });

  it('turns red and says so in words when the amount is over what is held', async () => {
    await render(setup({ value: '9', over: true }).view);
    expect(screen.getByTestId('amount-value')).toHaveStyle({ color: theme.color.status.danger });
    expect(screen.getByTestId('amount-value')).toHaveAccessibilityValue({
      text: 'Amount, 9 ETH, More than you have',
    });
  });

  it('draws the dollar estimate only when there is one', async () => {
    const { view } = setup({ value: '1', alt: 'about $1,200.00' });
    await render(view);
    expect(screen.getByText('about $1,200.00')).toBeOnTheScreen();
    await render(setup({ value: '1' }).view);
    expect(screen.queryByTestId('amount-alt')).toBeNull();
  });

  it('says what is available, with the estimate when there is one', async () => {
    await render(setup({ value: '1', alt: 'about $1,200.00', available: '9.2000 ETH' }).view);
    expect(screen.getByText('about $1,200.00 · max 9.2000 ETH')).toBeOnTheScreen();
    await render(setup({ value: '1', available: '9.2000 ETH' }).view);
    expect(screen.getByText('Available 9.2000 ETH')).toBeOnTheScreen();
  });

  it('offers 25%, 50% and Max', async () => {
    const { view, onPreset } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    await fireEvent.press(screen.getByRole('button', { name: '25%' }));
    expect(onPreset).toHaveBeenNthCalledWith(1, 'max');
    expect(onPreset).toHaveBeenNthCalledWith(2, 'quarter');
  });

  it('ignores every key and preset while disabled', async () => {
    const { view, onChange, onPreset } = setup({ disabled: true });
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: '5' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreset).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '5' })).toBeDisabled();
  });
});

import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { Checkbox, checkboxStates } from './Checkbox';
import { haptic } from './haptics';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

describe('Checkbox', () => {
  it('is a 26 point box that fills white when checked', async () => {
    await render(<Checkbox label="I understand" checked onChange={jest.fn()} />);
    expect(screen.getByTestId('checkbox-box')).toHaveStyle({
      backgroundColor: theme.color.action.primary,
      width: theme.size.checkbox,
      height: theme.size.checkbox,
    });
    expect(screen.getByRole('checkbox', { name: 'I understand' })).toBeChecked();
  });

  it('is empty when unchecked', async () => {
    await render(<Checkbox label="I understand" checked={false} onChange={jest.fn()} />);
    expect(screen.getByTestId('checkbox-box')).toHaveStyle({ backgroundColor: 'transparent' });
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it.each(checkboxStates)('%s state renders', async (state) => {
    await render(<Checkbox label="x" checked={false} onChange={jest.fn()} state={state} />);
    expect(screen.getByRole('checkbox')).toBeOnTheScreen();
  });

  it('error state outlines the box in the danger colour', async () => {
    await render(<Checkbox label="x" checked={false} onChange={jest.fn()} state="error" />);
    expect(screen.getByTestId('checkbox-box')).toHaveStyle({
      borderColor: theme.color.status.danger,
    });
  });

  it('disabled state dims and ignores presses', async () => {
    const onChange = jest.fn();
    await render(<Checkbox label="x" checked={false} onChange={onChange} state="disabled" />);
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await fireEvent.press(screen.getByRole('checkbox'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('toggles with a selection haptic', async () => {
    const onChange = jest.fn();
    await render(<Checkbox label="x" checked={false} onChange={onChange} />);
    await fireEvent.press(screen.getByRole('checkbox'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(haptic).toHaveBeenCalledWith('selection');
  });
});

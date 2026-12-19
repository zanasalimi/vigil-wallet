import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { GlassButton, GlassIconButton } from './Glass';

describe('GlassButton', () => {
  it('is a named button that presses', async () => {
    const onPress = jest.fn();
    await render(<GlassButton label="Paste" icon="clipboard" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shares a row equally when asked to fill', async () => {
    await render(<GlassButton label="Paste" fill onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Paste' })).toHaveStyle({ flex: 1 });
  });

  it('is announced and inert when disabled', async () => {
    const onPress = jest.fn();
    await render(<GlassButton label="Paste" disabled onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Paste' });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('GlassIconButton', () => {
  it('is a named button that presses', async () => {
    const onPress = jest.fn();
    await render(<GlassIconButton icon="flashlight" label="Turn the torch on" onPress={onPress} />);
    await fireEvent.press(screen.getByLabelText('Turn the torch on'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('turns white while the toggle is on, and says so without colour', async () => {
    await render(
      <GlassIconButton icon="flashlight" label="Turn the torch off" selected onPress={jest.fn()} />,
    );
    const button = screen.getByLabelText('Turn the torch off');
    expect(button).toHaveStyle({ backgroundColor: theme.color.text.primary });
    expect(button).toBeSelected();
  });
});

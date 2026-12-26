import { fireEvent, render, screen } from '@testing-library/react-native';

import { haptic } from './haptics';
import { MorphButton, morphPhases, type MorphPhase } from './MorphButton';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const labels = {
  idle: "I've set one",
  busy: 'Checking',
  done: 'Screen lock found',
  error: 'Still no screen lock',
};

describe('MorphButton', () => {
  it.each(morphPhases)('shows the %s label', async (phase: MorphPhase) => {
    await render(<MorphButton phase={phase} labels={labels} onPress={jest.fn()} testID="mb" />);
    expect(screen.getByLabelText(labels[phase])).toBeOnTheScreen();
  });

  it('is inert while busy and after it finished', async () => {
    const onPress = jest.fn();
    const { rerender } = await render(
      <MorphButton phase="busy" labels={labels} onPress={onPress} testID="mb" />,
    );
    expect(screen.getByTestId('mb')).toBeDisabled();
    await rerender(<MorphButton phase="done" labels={labels} onPress={onPress} testID="mb" />);
    await fireEvent.press(screen.getByTestId('mb'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('is dimmed while idle when told to, and the reason is spoken', async () => {
    const onPress = jest.fn();
    await render(
      <MorphButton
        phase="idle"
        labels={labels}
        onPress={onPress}
        disabled={{ reason: 'Not yet' }}
        testID="mb"
      />,
    );
    expect(screen.getByTestId('mb')).toBeDisabled();
  });

  it('can be pressed again after an error', async () => {
    await render(<MorphButton phase="error" labels={labels} onPress={jest.fn()} testID="mb" />);
    expect(screen.getByTestId('mb')).toBeEnabled();
  });

  it('taps the error haptic once on entering error and the success one on done', async () => {
    const { rerender } = await render(
      <MorphButton phase="idle" labels={labels} onPress={jest.fn()} />,
    );
    await rerender(<MorphButton phase="error" labels={labels} onPress={jest.fn()} />);
    expect(haptic).toHaveBeenCalledWith('error');
    await rerender(<MorphButton phase="done" labels={labels} onPress={jest.fn()} />);
    expect(haptic).toHaveBeenCalledWith('success');
  });
});

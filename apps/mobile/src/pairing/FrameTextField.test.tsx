import { fireEvent, render, screen } from '@testing-library/react-native';

import { copy } from '../copy/copy';
import { FrameTextField } from './FrameTextField';

jest.mock('../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

function setup(readText = jest.fn().mockResolvedValue('')) {
  const onParts = jest.fn();
  return {
    onParts,
    readText,
    element: <FrameTextField testID="f" onParts={onParts} readText={readText} />,
  };
}

describe('FrameTextField', () => {
  it('is a labelled field the user can type into, and hands over one part per word', async () => {
    const { onParts, element } = setup();
    await render(element);
    expect(screen.getByLabelText(copy.pairing.fieldLabel)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('f'), '  vgp1:1/2:AAAA\nvgp1:2/2:BBBB  ');
    await fireEvent.press(screen.getByTestId('f-submit'));
    expect(onParts).toHaveBeenCalledWith(['vgp1:1/2:AAAA', 'vgp1:2/2:BBBB']);
    expect(screen.getByTestId('f')).toHaveDisplayValue('');
  });

  it('says what to do when there is nothing to use, and hands over nothing', async () => {
    const { onParts, element } = setup();
    await render(element);
    await fireEvent.press(screen.getByTestId('f-submit'));
    await fireEvent.changeText(screen.getByTestId('f'), '   \n ');
    await fireEvent.press(screen.getByTestId('f-submit'));
    expect(onParts).not.toHaveBeenCalled();
    expect(screen.getByText(copy.pairing.pasteEmpty)).toBeOnTheScreen();
  });

  it('clears the message once the user types again', async () => {
    const { element } = setup();
    await render(element);
    await fireEvent.press(screen.getByTestId('f-submit'));
    await fireEvent.changeText(screen.getByTestId('f'), 'x');
    expect(screen.queryByText(copy.pairing.pasteEmpty)).toBeNull();
  });

  it('reads the clipboard only when Paste is pressed, into the field and not past it', async () => {
    const { onParts, readText, element } = setup(jest.fn().mockResolvedValue('vgp1:1/1:COMMIT\n'));
    await render(element);
    expect(readText).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('f-clipboard'));
    expect(readText).toHaveBeenCalledTimes(1);
    expect(await screen.findByDisplayValue('vgp1:1/1:COMMIT\n')).toBeOnTheScreen();
    expect(onParts).not.toHaveBeenCalled();
  });

  it('drops control characters a clipboard carries, keeping the line breaks', async () => {
    const { element } = setup(
      jest.fn().mockResolvedValue('vgp1:1/2:AA\u0000AA\nvgp1:2/2:BB\u007f\u0000'),
    );
    await render(element);
    await fireEvent.press(screen.getByTestId('f-clipboard'));
    expect(await screen.findByDisplayValue('vgp1:1/2:AAAA\nvgp1:2/2:BB')).toBeOnTheScreen();
  });
});

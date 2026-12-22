import { act, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { Odometer } from './Odometer';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(async () => {
  jest.useRealTimers();
  await act(() => {
    setReduceMotion(false);
  });
});

const hiddenToo = { includeHiddenElements: true } as const;

describe('Odometer', () => {
  it('reads the whole amount as one label', async () => {
    await render(<Odometer text="$12,480.52" variant="display-lg" />);
    expect(screen.getByLabelText('$12,480.52')).toBeOnTheScreen();
  });

  it('keeps the symbol and separators as plain text between the digit columns', async () => {
    await render(<Odometer text="$1,204.10" variant="display-lg" />);
    expect(screen.getByText('$', hiddenToo)).toBeOnTheScreen();
    expect(screen.getByText(',', hiddenToo)).toBeOnTheScreen();
    expect(screen.getByText('.', hiddenToo)).toBeOnTheScreen();
  });

  it('shows no arrow on the first value', async () => {
    await render(<Odometer text="$5.00" variant="display-lg" />);
    expect(screen.queryByTestId('odometer-arrow', hiddenToo)).toBeNull();
  });

  it('shows an up arrow when the value rises and clears it after 900 ms', async () => {
    const { rerender } = await render(<Odometer text="$5.00" variant="display-lg" />);
    await rerender(<Odometer text="$6.00" variant="display-lg" />);
    expect(screen.getByTestId('odometer-arrow', hiddenToo)).toHaveTextContent('\u25B2');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(900);
    });
    expect(screen.queryByTestId('odometer-arrow', hiddenToo)).toBeNull();
  });

  it('shows a down arrow when the value falls', async () => {
    const { rerender } = await render(<Odometer text="$6.00" variant="display-lg" />);
    await rerender(<Odometer text="$5.00" variant="display-lg" />);
    expect(screen.getByTestId('odometer-arrow', hiddenToo)).toHaveTextContent('\u25BC');
  });

  it('does not flash when asked not to', async () => {
    const { rerender } = await render(<Odometer text="$5.00" variant="display-lg" flash={false} />);
    await rerender(<Odometer text="$6.00" variant="display-lg" flash={false} />);
    expect(screen.queryByTestId('odometer-arrow', hiddenToo)).toBeNull();
  });

  it('hides the rolling digits from a screen reader, so the amount is read as one value', async () => {
    await render(<Odometer text="$12.50" variant="display-lg" />);
    const cells = screen.getByTestId('odometer-cells', hiddenToo);
    expect(cells).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(cells).toHaveProp('accessibilityElementsHidden', true);
    expect(screen.getByTestId('odometer')).toHaveProp('accessibilityLabel', '$12.50');
  });

  it('leaves the speaking to its owner when grouped', async () => {
    await render(<Odometer text="$5.00" variant="display-lg" grouped />);
    expect(screen.getByTestId('odometer')).not.toHaveProp('accessible', true);
    expect(screen.getByTestId('odometer')).not.toHaveProp('accessibilityLabel');
  });

  it('holds the spoken label for five seconds while the price ticks', async () => {
    const { rerender } = await render(<Odometer text="$5.00" variant="display-lg" />);
    await rerender(<Odometer text="$6.00" variant="display-lg" />);
    expect(screen.getByTestId('odometer')).toHaveProp('accessibilityLabel', '$5.00');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    await rerender(<Odometer text="$7.00" variant="display-lg" />);
    expect(screen.getByTestId('odometer')).toHaveProp('accessibilityLabel', '$7.00');
  });

  it('lets a caller set the symbol and the cents in their own style', async () => {
    await render(
      <Odometer
        text="$1.50"
        variant="display-lg"
        styleFor={(char) => (char === '$' ? { variant: 'title-1', color: 'secondary' } : {})}
      />,
    );
    expect(screen.getByText('$', hiddenToo)).toBeOnTheScreen();
  });

  it('sets every digit at once under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const { rerender } = await render(<Odometer text="$5.00" variant="display-lg" />);
    await rerender(<Odometer text="$9.99" variant="display-lg" />);
    expect(screen.getByTestId('odometer')).toBeOnTheScreen();
  });

  it('survives a number that grows a digit', async () => {
    const { rerender } = await render(<Odometer text="$99.99" variant="display-lg" />);
    await rerender(<Odometer text="$100.00" variant="display-lg" />);
    expect(screen.getByTestId('odometer')).toBeOnTheScreen();
  });
});

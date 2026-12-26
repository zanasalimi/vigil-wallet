import { act, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { Spinner } from './Spinner';

afterEach(async () => {
  await act(() => {
    setReduceMotion(false);
  });
});

describe('Spinner', () => {
  it('turns a ring of dots and hides itself from screen readers', async () => {
    await render(<Spinner />);
    const spinner = screen.getByTestId('spinner', { includeHiddenElements: true });
    expect(spinner).toHaveProp('accessibilityElementsHidden', true);
    expect(screen.queryByTestId('spinner-still', { includeHiddenElements: true })).toBeNull();
  });

  it('is three still dots under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    await render(<Spinner />);
    const still = screen.getByTestId('spinner-still', { includeHiddenElements: true });
    expect(still.children).toHaveLength(3);
  });

  it('takes its size from the caller', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    await render(<Spinner size={30} />);
    expect(screen.getByTestId('spinner-still', { includeHiddenElements: true })).toHaveStyle({
      width: 30,
      height: 30,
    });
  });
});

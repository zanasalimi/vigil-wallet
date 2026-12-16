import { act, render, screen } from '@testing-library/react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { MorphText } from './MorphText';

afterEach(async () => {
  jest.useRealTimers();
  await act(() => {
    setReduceMotion(false);
  });
});

describe('MorphText', () => {
  it('shows its text at rest, with nothing leaving', async () => {
    await render(<MorphText>Copy</MorphText>);
    expect(screen.getByText('Copy')).toBeOnTheScreen();
    expect(screen.queryByTestId('morph-previous')).toBeNull();
  });

  it('keeps the old words on their way out while the new ones arrive', async () => {
    const { rerender } = await render(<MorphText>Copy</MorphText>);
    await rerender(<MorphText>Copied</MorphText>);
    expect(screen.getByText('Copied')).toBeOnTheScreen();
    expect(screen.getByText('Copy', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByTestId('morph-previous', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('drops the old words once the spring has settled', async () => {
    jest.useFakeTimers();
    const { rerender } = await render(<MorphText>Copy</MorphText>);
    await rerender(<MorphText>Copied</MorphText>);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    expect(screen.queryByText('Copy', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Copied')).toBeOnTheScreen();
  });

  it('passes its type styling to both layers', async () => {
    const { rerender } = await render(
      <MorphText variant="headline" weight="600">
        Copy
      </MorphText>,
    );
    await rerender(
      <MorphText variant="headline" weight="600">
        Copied
      </MorphText>,
    );
    expect(screen.getByText('Copied')).toHaveStyle({ fontSize: 17 });
    expect(screen.getByText('Copy', { includeHiddenElements: true })).toHaveStyle({ fontSize: 17 });
  });

  it('still swaps under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const { rerender } = await render(<MorphText>Copy</MorphText>);
    await rerender(<MorphText>Copied</MorphText>);
    expect(screen.getByText('Copied')).toBeOnTheScreen();
  });
});

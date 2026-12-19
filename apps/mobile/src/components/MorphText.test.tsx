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

  it('updates in place, without a morph, while the morph key stays the same', async () => {
    const { rerender } = await render(<MorphText morphKey="idle">Pending 42 s</MorphText>);
    await rerender(<MorphText morphKey="idle">Pending 43 s</MorphText>);
    expect(screen.getByText('Pending 43 s')).toBeOnTheScreen();
    expect(screen.queryByText('Pending 42 s', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('morph-previous', { includeHiddenElements: true })).toBeNull();
  });

  it('morphs when the morph key changes', async () => {
    const { rerender } = await render(<MorphText morphKey="idle">Pending 43 s</MorphText>);
    await rerender(<MorphText morphKey="ask">Speed up this send?</MorphText>);
    expect(screen.getByTestId('morph-previous', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('Pending 43 s', { includeHiddenElements: true })).toBeOnTheScreen();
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

  it('trades one name for the next with the name morph, then drops the old one', async () => {
    jest.useFakeTimers();
    const { rerender } = await render(<MorphText kind="name">Main</MorphText>);
    await rerender(<MorphText kind="name">Savings</MorphText>);
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByTestId('morph-previous', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    expect(screen.queryByTestId('morph-previous', { includeHiddenElements: true })).toBeNull();
  });

  it('swaps a name by fading only under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const { rerender } = await render(<MorphText kind="name">Main</MorphText>);
    await rerender(<MorphText kind="name">Savings</MorphText>);
    expect(screen.getByText('Savings')).toBeOnTheScreen();
    expect(screen.getByText('Main', { includeHiddenElements: true })).toBeOnTheScreen();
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

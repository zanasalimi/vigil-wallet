import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { ResultLine } from './ResultLine';

describe('ResultLine', () => {
  it('puts a bold headline and its detail on one line, split by a dot', async () => {
    await render(
      <ResultLine tone="warning" title="First time sending here" message="double-check it" />,
    );
    expect(screen.getByTestId('result-line')).toHaveTextContent(
      'First time sending here · double-check it',
    );
  });

  it('runs a headline that ends a sentence straight into its detail', async () => {
    await render(
      <ResultLine
        tone="danger"
        title="Looks like Sara, but isn't."
        message="Check every character."
      />,
    );
    expect(screen.getByTestId('result-line')).toHaveTextContent(
      "Looks like Sara, but isn't. Check every character.",
    );
  });

  it('tints a danger line red and leaves the others on the plain surface', async () => {
    const { rerender } = await render(<ResultLine tone="danger" title="No" message="Stop" />);
    expect(screen.getByTestId('result-line')).toHaveStyle({
      backgroundColor: theme.color.status['danger-bg'],
    });
    await rerender(<ResultLine tone="warning" title="Careful" message="Look twice" />);
    expect(screen.getByTestId('result-line')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
    });
  });

  it('names its kind to screen readers so colour is never the only signal', async () => {
    await render(<ResultLine tone="danger" title="No" message="Stop" />);
    expect(screen.getByTestId('result-line').props['accessibilityLabel']).toBe('Danger. No. Stop');
    expect(screen.getByTestId('result-line')).toHaveProp('accessibilityRole', 'alert');
  });

  it('keeps the icon beside the first line of text and not centred on a wrapped block', async () => {
    await render(<ResultLine tone="info" title="Heads up" message="Detail" />);
    expect(screen.getByTestId('result-line')).toHaveStyle({ alignItems: 'flex-start' });
  });

  it('sits flush with the field above it', async () => {
    await render(<ResultLine tone="info" title="Heads up" message="Detail" />);
    expect(screen.getByTestId('result-line')).not.toHaveStyle({ marginHorizontal: 6 });
  });
});

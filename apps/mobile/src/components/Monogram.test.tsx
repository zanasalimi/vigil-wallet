import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { Monogram, monogramSizes } from './Monogram';

const hidden = { includeHiddenElements: true };

describe('Monogram', () => {
  it('draws the first letter in upper case', async () => {
    await render(<Monogram name="sara" />);
    expect(screen.getByText('S', hidden)).toBeOnTheScreen();
  });

  it('uses a question mark when there is no name', async () => {
    await render(<Monogram name=" " />);
    expect(screen.getByText('?', hidden)).toBeOnTheScreen();
  });

  it('takes a wide character whole instead of half a pair', async () => {
    await render(<Monogram name={'\u{1F600} Joy'} />);
    expect(screen.getByText('\u{1F600}', hidden)).toBeOnTheScreen();
  });

  it.each(monogramSizes)('%s is a circle', async (size) => {
    await render(<Monogram name="a" size={size} />);
    expect(screen.getByTestId('monogram', hidden)).toHaveStyle({ borderRadius: theme.radius.full });
  });

  it('is hidden from screen readers because the name beside it is the label', async () => {
    await render(<Monogram name="a" />);
    expect(screen.getByTestId('monogram', hidden)).toHaveProp('accessibilityElementsHidden', true);
  });
});

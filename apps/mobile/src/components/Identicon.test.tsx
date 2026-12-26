import { render, screen } from '@testing-library/react-native';

import { Identicon } from './Identicon';

import { identiconSizes } from './metrics';

describe('Identicon', () => {
  it.each(Object.entries(identiconSizes))('draws the %s size at %i', async (_name, size) => {
    await render(<Identicon address="0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F" size={size} />);
    const face = screen.getByTestId('identicon', { includeHiddenElements: true });
    expect(face).toHaveProp('width', size);
    expect(face).toHaveProp('height', size);
  });

  it('draws at the size asked for and hides from screen readers', async () => {
    await render(<Identicon address="0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F" size={32} />);
    const face = screen.getByTestId('identicon', { includeHiddenElements: true });
    expect(face).toHaveProp('width', 32);
    expect(face).toHaveProp('accessibilityElementsHidden', true);
  });
});

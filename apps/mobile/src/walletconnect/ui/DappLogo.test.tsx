import { render, screen } from '@testing-library/react-native';

import { DappLogo, dappLogoSizes } from './DappLogo';

const hidden = { includeHiddenElements: true };

describe('DappLogo', () => {
  it('draws the bundled logo for a known site', async () => {
    await render(<DappLogo host="app.uniswap.org" />);
    expect(screen.getByTestId('dapp-logo-image', hidden)).toBeOnTheScreen();
  });

  it('draws the first letter for an unknown site', async () => {
    await render(<DappLogo host="www.sara.example" />);
    expect(screen.getByText('S', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('dapp-logo-image', hidden)).toBeNull();
  });

  it('never gives a look-alike the real face', async () => {
    await render(<DappLogo host="app.uniswap.org.evil.xyz" />);
    expect(screen.queryByTestId('dapp-logo-image', hidden)).toBeNull();
  });

  it.each([
    ['chip', 28],
    ['row', 44],
    ['hero', 64],
  ] as const)('%s is %d wide and square', async (size, side) => {
    await render(<DappLogo host="aave.com" size={size} />);
    expect(screen.getByTestId('dapp-logo', hidden)).toHaveStyle({ height: side, width: side });
  });

  it('covers every size', () => {
    expect(dappLogoSizes).toEqual(['chip', 'row', 'hero']);
  });

  it('is hidden from screen readers because the name beside it is the label', async () => {
    await render(<DappLogo host="aave.com" />);
    expect(screen.getByTestId('dapp-logo', hidden)).toHaveProp('accessibilityElementsHidden', true);
  });
});

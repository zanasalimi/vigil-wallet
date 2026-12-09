import { render, screen } from '@testing-library/react-native';

import { DomainDisplay } from './DomainDisplay';

describe('DomainDisplay', () => {
  it('draws a monogram of the registrable domain instead of fetching the dapp icon', async () => {
    await render(<DomainDisplay host="app.uniswap.org" />);
    expect(
      screen.getByTestId('domain-monogram', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.getByText('U', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByTestId('domain-monogram', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
  });

  it('uses the first letter of an IDN as written in punycode', async () => {
    await render(<DomainDisplay host="xn--uniswp-7nf.org" />);
    expect(screen.getByText('X', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('shows the registrable domain as the title and the full host below', async () => {
    await render(<DomainDisplay host="app.uniswap.org" />);
    expect(screen.getByText('uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
  });

  it('marks the line that carries the whole host for the end-to-end flows', async () => {
    await render(<DomainDisplay host="app.uniswap.org" />);
    expect(screen.getByTestId('wc-domain')).toHaveTextContent('app.uniswap.org');
    await render(<DomainDisplay host="uniswap.org" />);
    expect(screen.getAllByTestId('wc-domain').at(-1)).toHaveTextContent('uniswap.org');
  });

  it('shows one line when the host is the registrable domain', async () => {
    await render(<DomainDisplay host="uniswap.org" />);
    expect(screen.getAllByText('uniswap.org')).toHaveLength(1);
  });

  it('shows an IDN as punycode with the Unicode form only in a labelled line', async () => {
    await render(<DomainDisplay host="xn--uniswp-7nf.org" />);
    expect(screen.getByText('xn--uniswp-7nf.org')).toBeOnTheScreen();
    expect(
      screen.getByText('Shown as xn--uniswp-7nf.org. Its letters look like: uniswаp.org'),
    ).toBeOnTheScreen();
  });

  it('wraps long hosts instead of truncating them', async () => {
    await render(<DomainDisplay host="a.very.long.subdomain.example.org" />);
    expect(screen.getByText('a.very.long.subdomain.example.org')).not.toHaveProp('numberOfLines');
  });
});

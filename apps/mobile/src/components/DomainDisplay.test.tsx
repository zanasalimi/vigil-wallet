import { render, screen } from '@testing-library/react-native';

import { DomainDisplay } from './DomainDisplay';

describe('DomainDisplay', () => {
  it('shows the registrable domain as the title and the full host below', async () => {
    await render(<DomainDisplay host="app.uniswap.org" />);
    expect(screen.getByText('uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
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

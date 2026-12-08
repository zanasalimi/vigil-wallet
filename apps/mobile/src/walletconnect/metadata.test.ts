import { walletConnectMetadata } from './metadata';

describe('walletConnectMetadata', () => {
  it('names the wallet with the configured public address', () => {
    expect(walletConnectMetadata('https://wallet.example.org')).toEqual({
      name: 'Vigil',
      description: 'Self-custody wallet that checks what you sign.',
      url: 'https://wallet.example.org',
      icons: [],
    });
  });

  it('is null without a configured address, so no client is started with a made-up one', () => {
    expect(walletConnectMetadata(null)).toBeNull();
  });
});

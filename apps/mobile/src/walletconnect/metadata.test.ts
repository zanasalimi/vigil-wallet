import { devMetadataUrl, metadataUrlFor, walletConnectMetadata } from './metadata';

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

describe('metadataUrlFor', () => {
  it('uses the configured address in every build', () => {
    expect(metadataUrlFor('https://wallet.example.org', false)).toBe('https://wallet.example.org');
    expect(metadataUrlFor('https://wallet.example.org', true)).toBe('https://wallet.example.org');
  });

  it('falls back to a labelled placeholder only in development builds', () => {
    expect(metadataUrlFor(null, true)).toBe(devMetadataUrl);
    expect(metadataUrlFor(null, false)).toBeNull();
  });
});

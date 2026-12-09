import { render, screen } from '@testing-library/react-native';

import { linkInbox } from '../src/walletconnect/links';

let mockParams: Record<string, string | undefined> = {};

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Redirect: ({ href }: { href: string }) => <Text>{`redirect to ${href}`}</Text>,
    useLocalSearchParams: () => mockParams,
  };
});

import WalletConnectLinkRoute from '../app/wc';

describe('wc route', () => {
  beforeEach(() => {
    linkInbox.take();
  });

  it('keeps the pairing code of a vigil://wc link and goes home', async () => {
    mockParams = { uri: 'wc:abc@2?relay-protocol=irn&symKey=k' };
    await render(<WalletConnectLinkRoute />);
    expect(screen.getByText('redirect to /')).toBeOnTheScreen();
    expect(linkInbox.take()?.uri).toBe('wc:abc@2?relay-protocol=irn&symKey=k');
  });

  it('goes home without keeping anything when the code is not a WalletConnect one', async () => {
    mockParams = { uri: 'https://example.com' };
    await render(<WalletConnectLinkRoute />);
    expect(screen.getByText('redirect to /')).toBeOnTheScreen();
    expect(linkInbox.take()).toBeNull();
  });

  it('goes home when the link has no code', async () => {
    mockParams = {};
    await render(<WalletConnectLinkRoute />);
    expect(linkInbox.take()).toBeNull();
  });
});

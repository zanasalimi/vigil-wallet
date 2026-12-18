import { fireEvent, render, screen } from '@testing-library/react-native';

import type { RefusalCode } from '../requests';
import { RefusalSheet } from './RefusalSheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

const cases: [RefusalCode, string, string][] = [
  [
    'eth_sign_refused',
    'Vigil never signs eth_sign',
    'This kind of signature can approve anything without showing what. Ask the app for a normal transaction or message.',
  ],
  [
    'old_typed_data_refused',
    "Vigil can't read this signature",
    "This older kind of typed-data signature can't say what each field means. Ask the app for a current one.",
  ],
  [
    'account_not_connected',
    'Account not connected',
    "The app asked to use an account that isn't connected. Nothing was signed.",
  ],
  [
    'contract_creation_refused',
    "Contracts can't be deployed",
    "Vigil doesn't deploy contracts. Nothing was signed.",
  ],
  [
    'method_unsupported',
    'Request not supported',
    "app.example.org asked for something Vigil doesn't support. Nothing was signed.",
  ],
  [
    'chain_unsupported',
    'Network not supported',
    "Vigil doesn't know this network, so it can't check the request.",
  ],
  [
    'chain_not_in_session',
    'Network not connected',
    'app.example.org asked to add a network to its connection. Disconnect it and connect again to choose networks. Nothing changed.',
  ],
  [
    'chain_mismatch',
    'Network mismatch',
    'app.example.org sent a transaction for a different network than the one it asked on. Nothing was signed.',
  ],
  [
    'site_flagged',
    'Site disconnected',
    'app.example.org is now flagged as unsafe, so Vigil disconnected it. Nothing was signed.',
  ],
  [
    'request_invalid',
    "Vigil can't read this request",
    'app.example.org sent a request that is incomplete or too large. Nothing was signed.',
  ],
  [
    'network_unreachable',
    "Can't check the network",
    'Check your connection and ask the app to try again.',
  ],
  [
    'would_fail',
    'This transaction would fail',
    'The network says this transaction from app.example.org would fail',
  ],
  [
    'limit_failed',
    "Couldn't limit this approval",
    "Vigil couldn't set the amount you chose for the request from app.example.org. Nothing was signed.",
  ],
  ['signing_unavailable', "Can't sign right now", 'Nothing was signed. Try again.'],
  ['send_failed', "Couldn't send the transaction", "so it isn't sent twice."],
  [
    'request_failed',
    'Request stopped',
    'Something went wrong with the request from app.example.org. Nothing was signed.',
  ],
];

describe('RefusalSheet', () => {
  it('names a network it knows and never prints a chain id', async () => {
    await render(
      <RefusalSheet
        visible
        info={{
          code: 'chain_unsupported',
          method: 'wallet_switchEthereumChain',
          domain: 'a.example',
          chainId: 56,
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.queryByText(/56/)).toBeNull();
    expect(screen.getByText('Network not supported')).toBeOnTheScreen();
  });

  it.each([
    [56, 'Not one Vigil supports'],
    [137, 'Polygon'],
  ])('says for chain %d that the network is %s', async (chainId, shown) => {
    await render(
      <RefusalSheet
        visible
        info={{ code: 'chain_unsupported', method: 'm', domain: 'a.example', chainId }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.getByText(shown)).toBeOnTheScreen();
  });

  it('draws the kit blocked sheet: eyes, facts card, red banner and Close', async () => {
    await render(
      <RefusalSheet
        visible
        info={{
          code: 'eth_sign_refused',
          method: 'eth_sign',
          domain: 'app.uniswap.org',
          account: '0x8F3a91C2d1000000000000000000000000004e2B',
          signed: '0x8a3f00000000000000000000000000000000be21',
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.getByText('App')).toBeOnTheScreen();
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText('From')).toBeOnTheScreen();
    expect(screen.getByText('0x8F3a…4e2B')).toBeOnTheScreen();
    expect(screen.getByText('Asked to sign')).toBeOnTheScreen();
    expect(screen.getByText('0x8a3f…be21')).toBeOnTheScreen();
    expect(screen.getByText('Signing is blocked')).toBeOnTheScreen();
    expect(screen.getByText("Vigil won't sign this. Nothing was signed.")).toBeOnTheScreen();
    expect(screen.getByText('Close')).toBeOnTheScreen();
  });

  it('does not claim nothing was signed when a signed transaction failed to send', async () => {
    await render(
      <RefusalSheet
        visible
        info={{ code: 'send_failed', method: 'eth_sendTransaction', domain: 'a.example' }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.queryByText('Signing is blocked')).toBeNull();
  });

  it.each(cases)('%s explains what happened', async (code, title, message) => {
    await render(
      <RefusalSheet
        visible
        info={{ code, method: 'wallet_sendCalls', domain: 'app.example.org' }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.getByText(title)).toBeOnTheScreen();
    expect(screen.getByText(message, { exact: false })).toBeOnTheScreen();
  });

  it('names the chain for the unknown-network and mainnet cases', async () => {
    await render(
      <RefusalSheet
        visible
        info={{
          code: 'mainnet_off',
          method: 'wallet_switchEthereumChain',
          domain: 'a.example',
          chainId: 1,
        }}
        onDismiss={() => undefined}
      />,
    );
    expect(
      screen.getByText(
        'This app needs Ethereum, a mainnet. Turn on mainnet in Settings, then connect again.',
      ),
    ).toBeOnTheScreen();
  });

  it('is informational: one dismiss control and nothing that confirms', async () => {
    const onDismiss = jest.fn();
    await render(
      <RefusalSheet
        visible
        info={{ code: 'eth_sign_refused', method: 'eth_sign', domain: 'a.example' }}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.queryByText('Connect')).toBeNull();
    expect(screen.queryByText('Approve')).toBeNull();
    await fireEvent.press(screen.getByTestId('wc-close'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('shows which app asked, as plain text', async () => {
    await render(
      <RefusalSheet
        visible
        info={{ code: 'eth_sign_refused', method: 'eth_sign', domain: 'a.example' }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.getByText('a.example')).toBeOnTheScreen();
    expect(screen.getByText('Close')).toBeOnTheScreen();
  });

  it('never shows the raw method name', async () => {
    await render(
      <RefusalSheet
        visible
        info={{ code: 'method_unsupported', method: 'wallet_sendCalls', domain: 'a.example' }}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.queryByText(/wallet_sendCalls/)).toBeNull();
  });
});

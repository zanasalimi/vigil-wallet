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
    "Vigil won't sign blind messages",
    "This request would let an app sign anything, even a transfer you can't see.",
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
    "Vigil doesn't support that network yet",
    'It can only connect to networks it can check.',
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
    expect(screen.getByText("Vigil doesn't support that network yet")).toBeOnTheScreen();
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
    expect(screen.getByTestId('wc-refusal-domain')).toHaveTextContent('a.example');
    expect(screen.getByText('OK')).toBeOnTheScreen();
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

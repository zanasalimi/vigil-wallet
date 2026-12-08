import { routeMethod, type MethodRoute } from './methods';

describe('routeMethod', () => {
  it.each<[string, MethodRoute]>([
    ['eth_sendTransaction', { kind: 'send_transaction' }],
    ['personal_sign', { kind: 'personal_sign' }],
    ['wallet_switchEthereumChain', { kind: 'switch_chain' }],
    ['wallet_addEthereumChain', { kind: 'add_chain' }],
    ['wallet_watchAsset', { kind: 'watch_asset' }],
    ['eth_sign', { kind: 'refuse', code: 'eth_sign_refused' }],
    ['eth_signTypedData', { kind: 'refuse', code: 'old_typed_data_refused' }],
    ['eth_signTypedData_v3', { kind: 'refuse', code: 'old_typed_data_refused' }],
    ['eth_signTypedData_v4', { kind: 'refuse', code: 'old_typed_data_refused' }],
    ['eth_signTransaction', { kind: 'refuse', code: 'method_unsupported' }],
    ['wallet_sendCalls', { kind: 'refuse', code: 'method_unsupported' }],
  ])('routes %s', (method, route) => {
    expect(routeMethod(method)).toEqual(route);
  });

  it.each(['', 'ETH_SIGN', 'eth_sign ', 'Eth_SendTransaction', 'eth_signTypedData_v5'])(
    'refuses the near miss %j instead of guessing',
    (method) => {
      expect(routeMethod(method)).toEqual({ kind: 'refuse', code: 'method_unsupported' });
    },
  );
});

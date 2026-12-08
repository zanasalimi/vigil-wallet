export type MethodRoute =
  | { kind: 'send_transaction' }
  | { kind: 'personal_sign' }
  | { kind: 'switch_chain' }
  | { kind: 'add_chain' }
  | { kind: 'watch_asset' }
  | { kind: 'refuse'; code: 'eth_sign_refused' | 'old_typed_data_refused' | 'method_unsupported' };

const typedData = new Set(['eth_signTypedData', 'eth_signTypedData_v3', 'eth_signTypedData_v4']);

/** How a request method is handled. Anything not listed here is refused, never guessed at. */
export function routeMethod(method: string): MethodRoute {
  switch (method) {
    case 'eth_sendTransaction':
      return { kind: 'send_transaction' };
    case 'personal_sign':
      return { kind: 'personal_sign' };
    case 'wallet_switchEthereumChain':
      return { kind: 'switch_chain' };
    case 'wallet_addEthereumChain':
      return { kind: 'add_chain' };
    case 'wallet_watchAsset':
      return { kind: 'watch_asset' };
    case 'eth_sign':
      return { kind: 'refuse', code: 'eth_sign_refused' };
    default:
      return typedData.has(method)
        ? { kind: 'refuse', code: 'old_typed_data_refused' }
        : { kind: 'refuse', code: 'method_unsupported' };
  }
}

/** JSON-RPC and WalletConnect error codes used in responses to dapps. */
export const rpcCodes = {
  userRejected: 4001,
  unauthorizedAccount: 4100,
  unsupportedMethod: 4200,
  unrecognizedChain: 4902,
  unsupportedChain: 5100,
  expired: 5000,
  invalidParams: -32602,
  rateLimited: -32005,
} as const;

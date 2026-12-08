import type {
  SignerAccount,
  SigningOutcome,
  TransactionRequest,
  TransactionSigner,
} from '../../src/signing/signer';

/** In-memory stand-in for the native signer: records requests and answers with a set outcome. */
export function fakeSigner(
  outcome: SigningOutcome,
  accounts: readonly SignerAccount[] = [],
): TransactionSigner & { requests: TransactionRequest[] } {
  const requests: TransactionRequest[] = [];
  return {
    requests,
    accounts: () => Promise.resolve(accounts),
    requestSignature: (request) => {
      requests.push(request);
      return Promise.resolve(outcome);
    },
  };
}

import type { SignContextInput, SignResult } from '../../modules/signer';
import { mainWallets, walletIdOf } from '../../test/fakes/wallets';
import { createNativeSigning, type NativeSigningDeps, type TypedDataRequest } from './native';

// A permit's or order's expiry is judged against the clock the core is given. Without the
// newest block time the core has only the phone's clock, and a clock set ahead makes a grant
// that lasts months look like one that lasts weeks.
describe('typed data and the chain clock', () => {
  it('hands the core the newest block time for typed data, as it does for transactions', async () => {
    const contexts: SignContextInput[] = [];
    const native: NativeSigningDeps = {
      wallets: () => Promise.resolve(mainWallets('0x1111111111111111111111111111111111111111')),
      isUnlocked: () => true,
      sign: (_input, _verdicts, context) => {
        contexts.push(context);
        const result: SignResult = { status: 'signed', signature: 'ab'.repeat(65) };
        return Promise.resolve(result);
      },
    };
    const head = { baseFeePerGas: 15n, gasLimit: 30_000_000n, timestamp: 1_700_000_000n };
    const request: TypedDataRequest & { head: typeof head } = {
      walletId: walletIdOf(0),
      chainId: 11155111,
      json: '{}',
      requester: { kind: 'dapp', domain: 'app.example.org', verified: true },
      assets: [],
      head,
    };
    await createNativeSigning(native).signTypedData(request);
    expect(contexts[0]?.head).toMatchObject({ timestamp: '1700000000' });
  });
});

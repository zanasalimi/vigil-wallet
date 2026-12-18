import { keccak256 } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { broadcastTransaction } from './broadcast';

const raw = '0x02f86a';
const hash = keccak256(raw);
const chain = chainById(11155111);

function accessOf(...readers: ChainReader[]): ChainAccess {
  return {
    signingPair: () => null,
    display: (_chain, count) => readers.slice(0, count),
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

const accepting = (url: string) => fakeReader(url, { broadcast: () => Promise.resolve(hash) });
const rejecting = (url: string, message: string) =>
  fakeReader(url, { broadcast: () => Promise.reject(new Error(message)) });

describe('broadcastTransaction', () => {
  it('counts success on either endpoint', async () => {
    expect(
      await broadcastTransaction(accessOf(rejecting('a', 'timeout'), accepting('b')), chain, raw),
    ).toEqual({ ok: true, hash });
  });

  it('computes the hash itself instead of trusting the node', async () => {
    const lying = fakeReader('a', {
      broadcast: () => Promise.resolve(`0x${'9'.repeat(64)}` as const),
    });
    expect(await broadcastTransaction(accessOf(lying), chain, raw)).toEqual({ ok: true, hash });
  });

  it('treats a transaction a node already knows as sent', async () => {
    expect(
      await broadcastTransaction(
        accessOf(rejecting('a', 'already known'), rejecting('b', 'already known')),
        chain,
        raw,
      ),
    ).toEqual({ ok: true, hash });
  });

  it.each([
    ['nonce too low', 'slot-used'],
    ['replacement transaction underpriced', 'slot-used'],
    ['max fee per gas less than block base fee', 'fee-up'],
    ['transaction underpriced', 'fee-up'],
    ['insufficient funds for gas * price + value', 'balance'],
  ] as const)('maps "%s" to %s', async (message, reason) => {
    expect(
      await broadcastTransaction(
        accessOf(rejecting('a', message), rejecting('b', message)),
        chain,
        raw,
      ),
    ).toEqual({ ok: false, reason });
  });

  it('reports unreachable when nothing answers or no endpoint is live', async () => {
    expect(
      await broadcastTransaction(accessOf(rejecting('a', 'Network request failed')), chain, raw),
    ).toEqual({ ok: false, reason: 'unreachable' });
    expect(await broadcastTransaction(accessOf(), chain, raw)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});

import { encodeAbiParameters, type Address, type Hex } from 'viem';

import type { PairedState } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import type { Send } from '../api/signedRequest';
import { chainById } from '../chains/chains';
import { readDelayState } from '../vaults/chainRead';
import { loadQueue } from '../vaults/queue';
import { requestVaultQueue } from '../vaults/serverQueue';
import { emptyPersona, saveVault } from '../store/persona';
import { createStore } from '../store/store';
import type { VaultRecord } from '../vaults/types';
import { createGuardianController } from './controller';

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const chain = chainById(84532);
const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

const peer = {
  role: 'guardian' as const,
  own,
  peer: main,
  peerLabel: 'iPhone 15',
  chainId: '84532',
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
  createdAt: '1765000000',
};
const guarding: PairedState = {
  peer,
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: own, owner: main }],
};
const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay,
    canceller,
    owner: main,
    guardian: own,
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'iPhone 15',
  createdBlock: 95n,
  createdAtMs: 1,
  watchedAtMs: 1,
  queuedHere: [],
  tested: false,
};

/** One load of the guardian screen with every request and read written down. */
async function load(paired: PairedState) {
  const sent: string[] = [];
  const reads: string[] = [];
  const send: Send = (request) => {
    sent.push(`${request.method} ${request.path} ${String(request.body?.length ?? 0)}`);
    return Promise.resolve({ ok: false, reason: 'unavailable' });
  };
  const reader = (url: string) =>
    fakeReader(url, {
      head: () => {
        reads.push('head');
        return Promise.resolve({ number: 100n, timestamp: 1n, baseFeePerGas: 1n });
      },
      call: (_to, data) => {
        reads.push(`call ${data.slice(0, 10)}`);
        return Promise.resolve(word(5n));
      },
      code: () => {
        reads.push('code');
        return Promise.resolve('0x6080');
      },
      balance: () => {
        reads.push('balance');
        return Promise.resolve(10n ** 18n);
      },
      priorityFee: () => {
        reads.push('priorityFee');
        return Promise.resolve(1n);
      },
    });
  const access = accessWith([reader('a'), reader('b')]);
  const persona = createStore(
    paired.vaults.length > 0 ? saveVault(emptyPersona, record) : emptyPersona,
  );
  const vaultCore = {
    ...unavailableVaultCore,
    readCalls: () => [{ to: safe, data: null }],
    verify: () => ({ kind: 'protected' as const }),
    guardianGasFloor: () => 1n,
  };
  const controller = createGuardianController({
    chain,
    account: { signer: { kind: 'derived', index: 0 }, address: own, name: 'Guardian' },
    access,
    vaultCore,
    signer: fakeSigner({ kind: 'cancelled' }),
    persona,
    paired: () => paired,
    loadQueue: (stored) => {
      const pair = access.signingPair(chain);
      if (pair === null) return Promise.resolve({ kind: 'unavailable' });
      return loadQueue(
        { pair, core: vaultCore, vaultQueue: (query) => requestVaultQueue(send, query) },
        stored,
      );
    },
    readDelay: (stored) => {
      const pair = access.signingPair(chain);
      return pair === null ? Promise.resolve(null) : readDelayState(pair, stored.config.delay);
    },
    vaultWatch: () => Promise.resolve(true),
    nowMs: () => 5_000,
    replaced: () => Promise.resolve({ status: 'ok' }),
    forgetVault: () => Promise.resolve({ status: 'forgotten' }),
  });
  await controller.load();
  return { sent: sent.sort(), reads: reads.sort(), stage: controller.state.get().stage.kind };
}

describe('guardian screen requests', () => {
  it('reads all four vault slots, so a guardian that guards a vault looks like one that guards none', async () => {
    const guarded = await load(guarding);
    const decoy = await load({ peer: null, vaults: [] });
    const unscanned = await load({ peer, vaults: [] });
    expect(guarded.stage).toBe('watching');
    expect(decoy.stage).toBe('not-paired');
    expect(guarded.sent).toHaveLength(4);
    expect(decoy.sent).toEqual(guarded.sent);
    expect(unscanned.sent).toEqual(guarded.sent);
    expect(decoy.reads).toEqual(guarded.reads);
    expect(unscanned.reads).toEqual(guarded.reads);
  });
});

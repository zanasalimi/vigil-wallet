import type { Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { PairStepResult } from '../../modules/signer';
import type { ReaderPair } from '../rpc/access';
import { createStore } from '../store/store';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import type { VaultCore } from './core';
import { confirmGuardianReplacement } from './replacement';
import type { VaultConfig, VaultRecord } from './types';

const before: VaultConfig = {
  chainId: 84532,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  canceller: '0x3333333333333333333333333333333333333333',
  owner: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  guardian: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
};
const after: VaultConfig = {
  ...before,
  canceller: '0x4444444444444444444444444444444444444444',
  guardian: '0x27B1fdb04752bBc536007a920D24ACB045561c26',
};
const record: VaultRecord = {
  config: before,
  guardianLabel: 'Pixel 8',
  createdBlock: 10n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

const reader = () =>
  fakeReader('https://a.example', {
    code: () => Promise.resolve('0x6080' as Hex),
    call: () => Promise.resolve('0x01' as Hex),
  });
const pair: ReaderPair = [reader(), reader()];

function setup(options: {
  check: ReturnType<VaultCore['verify']>;
  native?: PairStepResult;
  pair?: ReaderPair;
}) {
  const persona = createStore<PersonaData>(saveVault(emptyPersona, record));
  const keepPin = jest.fn(() => Promise.resolve(options.native ?? { status: 'ok' as const }));
  const vaultCore: Pick<VaultCore, 'readCalls' | 'verify'> = {
    readCalls: () => [{ to: after.safe, data: null }],
    verify: jest.fn(() => options.check),
  };
  const run = () =>
    confirmGuardianReplacement({
      pair: options.pair ?? pair,
      vaultCore,
      after,
      guardianLabel: 'New phone',
      keepPin,
      persona,
    });
  return { persona, keepPin, run, vaultCore };
}

describe('confirming a guardian replacement', () => {
  it('moves the signer and then the app record to the new guardian once the chain shows it', async () => {
    const parts = setup({ check: { kind: 'protected' } });
    expect(await parts.run()).toBe('updated');
    // The signer gets the reads the core accepted, so it checks the new guardian itself.
    expect(parts.keepPin).toHaveBeenCalledWith('84532', after.safe, ['0x6080']);
    const stored = parts.persona.get().vaults[0];
    expect(stored?.config).toEqual(after);
    expect(stored?.guardianLabel).toBe('New phone');
    expect(stored?.createdBlock).toBe(10n);
    expect(stored?.handoverPending).toBe(true);
  });

  it('leaves both records alone while the chain still differs from the new vault', async () => {
    const parts = setup({ check: { kind: 'mismatch', field: 'modules' } });
    expect(await parts.run()).toBe('not-confirmed');
    expect(parts.keepPin).not.toHaveBeenCalled();
    expect(parts.persona.get().vaults[0]?.config).toEqual(before);
  });

  it('leaves both records alone when the chain cannot be read or the sources disagree', async () => {
    const failing = fakeReader('https://a.example', {
      code: () => Promise.reject(new Error('offline')),
      call: () => Promise.reject(new Error('offline')),
    });
    const parts = setup({ check: { kind: 'protected' }, pair: [failing, failing] });
    expect(await parts.run()).toBe('unavailable');
    expect(parts.keepPin).not.toHaveBeenCalled();
    expect(parts.persona.get().vaults[0]?.config).toEqual(before);
    const error = setup({ check: { kind: 'error' } });
    expect(await error.run()).toBe('unavailable');
    expect(error.persona.get().vaults[0]?.config).toEqual(before);
  });

  it('keeps the app record as it was when the signer refuses to move its pin', async () => {
    const parts = setup({
      check: { kind: 'protected' },
      native: { status: 'failed', reason: 'plan_mismatch' },
    });
    expect(await parts.run()).toBe('refused');
    expect(parts.persona.get().vaults[0]?.config).toEqual(before);
  });
});

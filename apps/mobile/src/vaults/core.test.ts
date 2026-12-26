jest.mock('@vigil/core-ffi', () => ({
  vaultPlan: jest.fn(),
  vaultReadCalls: jest.fn(),
  vaultVerify: jest.fn(),
  delayQueueCall: jest.fn(),
  delayExecuteCall: jest.fn(),
  delaySkipExpiredCall: jest.fn(),
  delayItemHash: jest.fn(),
  guardianCancelCall: jest.fn(),
  guardianGasFloor: jest.fn(),
  frameDecode: jest.fn(),
  frameMovedVault: jest.fn(),
  movedVaultConfig: jest.fn(),
  safeExecCall: jest.fn(),
  replaceGuardianTxMatching: jest.fn(),
  VaultField: { Singleton: 0, Owners: 3, CancellerCode: 15, NotDeployed: 16 },
  SafeOperation: { Call: 0, DelegateCall: 1 },
}));

import * as ffi from '@vigil/core-ffi';
import { getAddress } from 'viem';

import { coreVault } from './core';
import type { VaultConfig } from './types';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const canceller = '0x3333333333333333333333333333333333333333';
const config: VaultConfig = {
  chainId: 84532,
  safe,
  delay,
  canceller,
  owner,
  guardian,
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
};
const ffiConfig = { ...config, chainId: 84532n };
const buffer = (...bytes: number[]) => new Uint8Array(bytes).buffer;

function ffiError(tag: string, inner?: unknown) {
  return Object.assign(new Error(tag), { tag, ...(inner === undefined ? {} : { inner }) });
}

const mockFfi = {
  vaultPlan: jest.mocked(ffi.vaultPlan),
  vaultReadCalls: jest.mocked(ffi.vaultReadCalls),
  vaultVerify: jest.mocked(ffi.vaultVerify),
  delayQueueCall: jest.mocked(ffi.delayQueueCall),
  delayExecuteCall: jest.mocked(ffi.delayExecuteCall),
  delaySkipExpiredCall: jest.mocked(ffi.delaySkipExpiredCall),
  delayItemHash: jest.mocked(ffi.delayItemHash),
  guardianCancelCall: jest.mocked(ffi.guardianCancelCall),
  safeExecCall: jest.mocked(ffi.safeExecCall),
  replaceGuardianTxMatching: jest.mocked(ffi.replaceGuardianTxMatching),
  guardianGasFloor: jest.mocked(ffi.guardianGasFloor),
  frameDecode: jest.mocked(ffi.frameDecode),
  frameMovedVault: jest.mocked(ffi.frameMovedVault),
  movedVaultConfig: jest.mocked(ffi.movedVaultConfig),
};

beforeEach(() => {
  for (const mock of Object.values(mockFfi)) mock.mockReset();
});

describe('coreVault', () => {
  it('plans from the two accounts, the delay and a 32-byte salt', () => {
    mockFfi.vaultPlan.mockReturnValue({
      config: ffiConfig,
      gasReserve: '500000000000000',
      gasLimit: 3_000_000n,
    });
    const result = coreVault().plan({
      chainId: 84532,
      owner,
      guardian,
      cooldownHours: 48,
      salt: `0x${'cd'.repeat(32)}`,
    });
    expect(mockFfi.vaultPlan).toHaveBeenCalledWith({
      chainId: 84532n,
      owner,
      guardian,
      cooldownSecs: 172_800,
      salt: new Uint8Array(32).fill(0xcd).buffer,
    });
    expect(result).toEqual({
      ok: true,
      config,
      gasReserve: 500_000_000_000_000n,
      gasLimit: 3_000_000n,
    });
  });

  it.each([
    ['UnsupportedChain', 'unsupported-chain'],
    ['CooldownNotAllowed', 'cooldown'],
    ['SameOwner', 'same-owner'],
    ['BadAddress', 'bad-address'],
    ['BadSalt', 'bad-salt'],
    ['Internal', 'internal'],
  ] as const)('reports a %s refusal as %s', (tag, reason) => {
    mockFfi.vaultPlan.mockImplementation(() => {
      throw ffiError(tag);
    });
    expect(
      coreVault().plan({
        chainId: 84532,
        owner,
        guardian,
        cooldownHours: 24,
        salt: `0x${'00'.repeat(32)}`,
      }),
    ).toEqual({ ok: false, reason });
  });

  it('turns the core read calls into plain targets, an empty payload meaning the code', () => {
    mockFfi.vaultReadCalls.mockReturnValue([
      { to: safe, data: buffer(), value: '0' },
      { to: safe, data: buffer(0xa0, 0xf4), value: '0' },
    ]);
    expect(coreVault().readCalls(config)).toEqual([
      { to: safe, data: null },
      { to: safe, data: '0xa0f4' },
    ]);
  });

  it('verifies a snapshot and names the first field that differs', () => {
    mockFfi.vaultVerify.mockReturnValueOnce(undefined);
    expect(coreVault().verify(config, [new Uint8Array([1])])).toEqual({ kind: 'protected' });
    expect(mockFfi.vaultVerify).toHaveBeenCalledWith(ffiConfig, {
      results: [new Uint8Array([1]).buffer],
    });
    mockFfi.vaultVerify.mockImplementationOnce(() => {
      throw ffiError('Mismatch', { field: 3 });
    });
    expect(coreVault().verify(config, [])).toEqual({ kind: 'mismatch', field: 'owners' });
    mockFfi.vaultVerify.mockImplementationOnce(() => {
      throw ffiError('Internal');
    });
    expect(coreVault().verify(config, [])).toEqual({ kind: 'error' });
  });

  const item = { to: owner, value: 7n, data: '0xa9059cbb', operation: 0 } as const;

  it('builds the queue and execute calls from the typed item', () => {
    const built = { to: delay, data: buffer(1, 2), value: '0' };
    mockFfi.delayQueueCall.mockReturnValue(built);
    mockFfi.delayExecuteCall.mockReturnValue(built);
    expect(coreVault().queueCall(config, item)).toEqual({ to: delay, data: '0x0102', value: 0n });
    expect(coreVault().executeCall(config, item)).toEqual({ to: delay, data: '0x0102', value: 0n });
    expect(mockFfi.delayQueueCall).toHaveBeenCalledWith(ffiConfig, {
      to: owner,
      value: '7',
      data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]).buffer,
      operation: 0,
    });
  });

  it('returns null when the core refuses an item', () => {
    mockFfi.delayQueueCall.mockImplementation(() => {
      throw ffiError('Refused', { reasons: [] });
    });
    expect(coreVault().queueCall(config, item)).toBeNull();
  });

  it('reads the vault a handed-over frame names, with the calls that check it', () => {
    const frame = { kind: 'frame' } as unknown as ffi.Frame;
    mockFfi.frameDecode.mockReturnValue(frame);
    mockFfi.frameMovedVault.mockReturnValue({
      vault: { chainId: 84532n, safe, delay, canceller, owner, guardian },
      readCalls: [
        { to: safe, data: buffer(), value: '0' },
        { to: delay, data: buffer(1, 2), value: '0' },
      ],
    });
    const moved = coreVault().movedVault(['vgp1:1/1:AA'], 1_800_000_000);
    expect(mockFfi.frameDecode).toHaveBeenCalledWith(['vgp1:1/1:AA'], 1_800_000_000n);
    expect(moved?.owner).toBe(getAddress(owner));
    expect(moved?.guardian).toBe(getAddress(guardian));
    expect(moved?.calls).toEqual([
      { to: getAddress(safe), data: null },
      { to: getAddress(delay), data: '0x0102' },
    ]);
  });

  it('has no moved vault for a frame the core refuses', () => {
    mockFfi.frameDecode.mockImplementation(() => {
      throw ffiError('Malformed');
    });
    expect(coreVault().movedVault(['x'], 1)).toBeNull();
  });

  it('takes the whole configuration only from the core, once the reads show that vault', () => {
    mockFfi.frameDecode.mockReturnValue({} as ffi.Frame);
    const vault = { chainId: 84532n, safe, delay, canceller, owner, guardian };
    mockFfi.frameMovedVault.mockReturnValue({ vault, readCalls: [] });
    const moved = coreVault().movedVault(['x'], 1);
    if (moved === null) throw new Error('expected a moved vault');
    mockFfi.movedVaultConfig.mockReturnValue(ffiConfig);
    expect(coreVault().movedConfig(moved, [new Uint8Array([7])])).toEqual(config);
    expect(mockFfi.movedVaultConfig).toHaveBeenCalledWith(vault, { results: [buffer(7)] });
    mockFfi.movedVaultConfig.mockImplementation(() => {
      throw ffiError('Mismatch');
    });
    expect(coreVault().movedConfig(moved, [])).toBeNull();
  });

  it('asks the core what three cancels cost at a fee, as wei', () => {
    mockFfi.guardianGasFloor.mockReturnValue('900000000000000');
    expect(coreVault().guardianGasFloor(84532, 2_000_000_000n)).toBe(900_000_000_000_000n);
    expect(mockFfi.guardianGasFloor).toHaveBeenCalledWith(84532n, '2000000000');
  });

  it('has no floor when the core cannot price the chain', () => {
    mockFfi.guardianGasFloor.mockReturnValue(undefined);
    expect(coreVault().guardianGasFloor(1, 1n)).toBeNull();
  });

  it('treats a core that fails as a chain it cannot price', () => {
    mockFfi.guardianGasFloor.mockImplementation(() => {
      throw new Error('internal');
    });
    expect(coreVault().guardianGasFloor(84532, 1n)).toBeNull();
  });

  it('builds the call that clears expired items', () => {
    mockFfi.delaySkipExpiredCall.mockReturnValue({ to: delay, data: buffer(9), value: '0' });
    expect(coreVault().skipExpiredCall(config)).toEqual({ to: delay, data: '0x09', value: 0n });
  });

  const delayState = {
    txNonce: 5n,
    queueNonce: 7n,
    cooldown: 172_800n,
    expiration: 604_800n,
    headTimestamp: 1_000n,
  };

  it('builds the guardian cancel from the state the Delay was read in', () => {
    mockFfi.guardianCancelCall.mockReturnValue({
      to: canceller,
      data: buffer(0xc0, 0xde),
      value: '0',
    });
    expect(coreVault().cancelCall(config, delayState, 6n)).toEqual({
      to: canceller,
      data: '0xc0de',
      value: 0n,
    });
    expect(mockFfi.guardianCancelCall).toHaveBeenCalledWith(
      ffiConfig,
      {
        txNonce: '5',
        queueNonce: '7',
        cooldown: 172_800n,
        expiration: 604_800n,
        headTimestamp: 1_000n,
      },
      '6',
    );
  });

  it('returns null when the core will not build the cancel', () => {
    mockFfi.guardianCancelCall.mockImplementation(() => {
      throw ffiError('NonceOutOfRange');
    });
    expect(coreVault().cancelCall(config, delayState, 9n)).toBeNull();
  });

  it('hashes an item the way the Delay does, or null when the core refuses', () => {
    mockFfi.delayItemHash.mockReturnValueOnce(new Uint8Array(32).fill(0xab).buffer);
    expect(coreVault().itemHash(item)).toBe(`0x${'ab'.repeat(32)}`);
    mockFfi.delayItemHash.mockImplementationOnce(() => {
      throw ffiError('Refused', { reasons: [] });
    });
    expect(coreVault().itemHash(item)).toBeNull();
  });

  describe('execCall', () => {
    const tx = {
      chainId: 84532,
      safe,
      to: owner,
      value: 5n,
      data: '0xabcd',
      operation: 'call',
      nonce: 4n,
    } as const;
    const signatures = [
      { signer: owner, signature: `0x${'11'.repeat(65)}` },
      { signer: guardian, signature: `0x${'22'.repeat(65)}` },
    ] as const;

    it('asks the core to assemble the Safe call for both owners', () => {
      mockFfi.safeExecCall.mockReturnValue({ to: safe, data: buffer(1, 2), value: '0' });
      expect(coreVault().execCall(tx, [owner, guardian], signatures)).toEqual({
        to: getAddress(safe),
        data: '0x0102',
        value: 0n,
      });
      const [sent, owners, threshold, sigs] = mockFfi.safeExecCall.mock.calls[0] ?? [];
      expect(sent).toMatchObject({
        chainId: 84532n,
        safe,
        to: owner,
        value: '5',
        nonce: '4',
        operation: ffi.SafeOperation.Call,
      });
      expect(new Uint8Array(sent?.data ?? new ArrayBuffer(0))).toEqual(Uint8Array.of(0xab, 0xcd));
      expect(owners).toEqual([owner, guardian]);
      expect(threshold).toBe(2);
      expect(sigs).toHaveLength(2);
      expect(new Uint8Array(sigs?.[1]?.signature ?? new ArrayBuffer(0))).toEqual(
        new Uint8Array(65).fill(0x22),
      );
    });

    it('returns null when the core refuses the signatures', () => {
      mockFfi.safeExecCall.mockImplementation(() => {
        throw ffiError('Refused');
      });
      expect(coreVault().execCall(tx, [owner, guardian], signatures)).toBeNull();
    });
  });

  describe('replaceGuardianMatching', () => {
    const newGuardian = '0x4444444444444444444444444444444444444444';
    const newCanceller = '0x5555555555555555555555555555555555555555';
    const owners = [guardian, owner] as const;
    const modules = [canceller, delay] as const;
    const proposed = {
      chainId: 84532,
      safe: getAddress(safe),
      to: getAddress(delay),
      value: 0n,
      data: '0xabcd',
      operation: 'delegate_call',
      nonce: 7n,
    } as const;

    it('asks the core to check the proposal and for the vault it leaves behind and the vault it leaves behind', () => {
      mockFfi.replaceGuardianTxMatching.mockReturnValue({
        tx: {
          chainId: 84532n,
          safe,
          to: delay,
          value: '0',
          data: buffer(0xab, 0xcd),
          operation: ffi.SafeOperation.DelegateCall,
          nonce: '7',
        },
        config: { ...ffiConfig, guardian: newGuardian, canceller: newCanceller },
      });
      const replaced = coreVault().replaceGuardianMatching(
        config,
        owners,
        modules,
        newGuardian,
        7n,
        proposed,
      );
      expect(replaced).toEqual({
        tx: {
          chainId: 84532,
          safe: getAddress(safe),
          to: getAddress(delay),
          value: 0n,
          data: '0xabcd',
          operation: 'delegate_call',
          nonce: 7n,
        },
        after: {
          ...config,
          safe: getAddress(safe),
          delay: getAddress(delay),
          owner: getAddress(owner),
          guardian: getAddress(newGuardian),
          canceller: getAddress(newCanceller),
        },
      });
      expect(mockFfi.replaceGuardianTxMatching).toHaveBeenCalledWith(
        ffiConfig,
        [...owners],
        [...modules],
        newGuardian,
        '7',
        {
          chainId: 84532n,
          safe: getAddress(safe),
          to: getAddress(delay),
          value: '0',
          data: buffer(0xab, 0xcd),
          operation: ffi.SafeOperation.DelegateCall,
          nonce: '7',
        },
      );
    });

    it('returns null when the core refuses the reads, the new guardian or the proposal', () => {
      mockFfi.replaceGuardianTxMatching.mockImplementation(() => {
        throw ffiError('Refused');
      });
      expect(
        coreVault().replaceGuardianMatching(config, owners, modules, newGuardian, 7n, proposed),
      ).toBeNull();
    });
  });
});

import { getAddress } from 'viem';

import { encodeDescriptor, parseDescriptor, parseVaultAddress } from './descriptor';
import { vaultChainId } from './useVault';

const safe = getAddress('0x52908400098527886e0f7030069857d2e4169ee7');
const mixedWrong = safe.replace(/[a-f]/, (letter) => letter.toUpperCase());
const wrongCase = safe === mixedWrong ? safe.toLowerCase().replace('e', 'E') : mixedWrong;

describe('the vault descriptor', () => {
  it('round-trips the chain and the checksummed Safe', () => {
    const text = encodeDescriptor({ chainId: vaultChainId, safe });
    expect(parseDescriptor(text)).toEqual({
      kind: 'ok',
      candidate: { chainId: vaultChainId, safe },
    });
  });

  it('names the network and the address and nothing else', () => {
    expect(encodeDescriptor({ chainId: vaultChainId, safe })).toBe(
      `vigil-vault:${String(vaultChainId)}:${safe}`,
    );
  });

  it('rejects a network other than the one vaults run on', () => {
    expect(parseDescriptor(`vigil-vault:1:${safe}`)).toEqual({ kind: 'wrong-chain' });
  });

  it.each([
    ['empty text', ''],
    ['another scheme', `ethereum:${safe}@${String(vaultChainId)}`],
    ['a bare address', safe],
    ['a missing chain', `vigil-vault::${safe}`],
    ['a chain with a sign', `vigil-vault:+${String(vaultChainId)}:${safe}`],
    ['a chain with leading zeros', `vigil-vault:0${String(vaultChainId)}:${safe}`],
    ['a lower-case address', `vigil-vault:${String(vaultChainId)}:${safe.toLowerCase()}`],
    ['a bad checksum', `vigil-vault:${String(vaultChainId)}:${wrongCase}`],
    ['a short address', `vigil-vault:${String(vaultChainId)}:${safe.slice(0, 40)}`],
    ['trailing text', `vigil-vault:${String(vaultChainId)}:${safe}?amount=1`],
    ['a trailing newline', `vigil-vault:${String(vaultChainId)}:${safe}\n`],
    ['a huge payload', `vigil-vault:${String(vaultChainId)}:${safe}${'0'.repeat(10_000)}`],
    ['the zero address', `vigil-vault:${String(vaultChainId)}:0x${'0'.repeat(40)}`],
  ])('rejects %s', (_name, text) => {
    expect(parseDescriptor(text)).toEqual({ kind: 'invalid' });
  });
});

describe('a pasted vault address', () => {
  it('takes a checksummed address on the vault network', () => {
    expect(parseVaultAddress(safe)).toEqual({
      kind: 'ok',
      candidate: { chainId: vaultChainId, safe },
    });
  });

  it('takes a lower-case address and checksums it', () => {
    expect(parseVaultAddress(safe.toLowerCase())).toEqual({
      kind: 'ok',
      candidate: { chainId: vaultChainId, safe },
    });
  });

  it('trims what the clipboard adds around it', () => {
    expect(parseVaultAddress(`  ${safe}\n`).kind).toBe('ok');
  });

  it.each([
    ['empty text', ''],
    ['a mixed-case address with a bad checksum', wrongCase],
    ['a short address', safe.slice(0, 20)],
    ['text around the address', `send to ${safe}`],
    ['the zero address', `0x${'0'.repeat(40)}`],
    ['a huge paste', `${safe}${' '.repeat(10_000)}x`],
  ])('rejects %s', (_name, text) => {
    expect(parseVaultAddress(text)).toEqual({ kind: 'invalid' });
  });
});

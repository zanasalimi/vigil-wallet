import { getAddress, isAddress, zeroAddress } from 'viem';

import type { VaultCandidate } from '../wallet/native';
import { vaultChainId } from './useVault';

export type VaultSourceResult =
  { kind: 'ok'; candidate: VaultCandidate } | { kind: 'invalid' } | { kind: 'wrong-chain' };

const scheme = 'vigil-vault';
// The longest honest descriptor is the scheme, a ten digit chain id and a 42 character address.
const maxDescriptorLength = 80;
const maxPasteLength = 100;
const descriptorShape = /^vigil-vault:([1-9][0-9]{0,9}):(0x[0-9a-fA-F]{40})$/;
const addressShape = /^0x[0-9a-fA-F]{40}$/;

/** What the guardian phone shows as a QR: the network and the Safe, both public. */
export function encodeDescriptor(vault: VaultCandidate): string {
  return `${scheme}:${String(vault.chainId)}:${vault.safe}`;
}

/**
 * Reads a scanned code. It is attacker-controlled text, so it is held to one exact shape: the
 * Safe must already be written with its checksum, which catches a mistyped or tampered address
 * the way a bare lower-case one could not. Even then it is only a candidate: the chain decides.
 */
export function parseDescriptor(text: string): VaultSourceResult {
  if (text.length > maxDescriptorLength) return { kind: 'invalid' };
  const match = descriptorShape.exec(text);
  const chain = match?.[1];
  const safe = match?.[2];
  if (chain === undefined || safe === undefined) return { kind: 'invalid' };
  if (safe === zeroAddress || getAddress(safe) !== safe) return { kind: 'invalid' };
  if (Number(chain) !== vaultChainId) return { kind: 'wrong-chain' };
  return { kind: 'ok', candidate: { chainId: vaultChainId, safe } };
}

/** A vault address typed or pasted by the user. A mixed-case address must carry a valid checksum. */
export function parseVaultAddress(text: string): VaultSourceResult {
  if (text.length > maxPasteLength) return { kind: 'invalid' };
  const trimmed = text.trim();
  if (!addressShape.test(trimmed) || !isAddress(trimmed) || trimmed === zeroAddress) {
    return { kind: 'invalid' };
  }
  return { kind: 'ok', candidate: { chainId: vaultChainId, safe: getAddress(trimmed) } };
}

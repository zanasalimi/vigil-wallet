// JavaScript must never be able to reach functions that take or return secrets, or that set
// the server trust anchor. Those live on the native signer surface only. This test reads the
// generated bindings, so it fails if a build ever generates them from the signer surface.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);

function generated(path: string): string {
  try {
    return readFileSync(new URL(path, root), 'utf8');
  } catch {
    assert.fail(`${path} is missing; run "pnpm --filter @vigil/core-ffi bindings" first`);
  }
}

const typescript = generated('src/generated/vigil_core_ffi.ts');
const ffiTypescript = generated('src/generated/vigil_core_ffi-ffi.ts');
const cpp = generated('cpp/generated/vigil_core_ffi.cpp');

// Names from the native signer surface, in both the Rust spelling used by the C++ layer and
// the camel case used by the TypeScript layer.
const signerOnly = [
  'Seed',
  'provision',
  'unlock',
  'unlock_with_keys',
  'Session',
  'calibrate_kdf',
  'wake_matches',
  'FilterEntry',
  'FilterUpdate',
  'update_filter',
  'decoy_address',
  'install_trust_anchor',
  'TrustAnchor',
  'HardwareBinding',
  'KdfParams',
  'Provisioned',
  'Confirmation',
  'SealedPersona',
  'dev_fixtures',
  'DevFixture',
  'bip39_words',
  'calibrate_backup_kdf',
  'passphrase_strength',
  'open_backup',
  'OpenedBackup',
  'PassphraseStrength',
  'BackupWritten',
  'WalletImported',
  'WalletRemoved',
  'WalletError',
  'wallet_import',
  'wallet_import_preview',
  'wallet_list_create',
  'wallet_remove',
  'owner_account_addresses',
  'first_wallet_index',
  'recover_vault',
  'book_recovered',
  'wallet_list_fallback',
  'KeyError',
  'UnlockError',
  'BackupError',
  'HardwareKind',
  'HardwareError',
  'SlotId',
  'WordCount',
  // The signer-only `ReplaceGuardian` record shares its name with a public enum variant, so
  // the function that returns it stands in for both.
  'replace_guardian_request',
  'replace_guardian_request_matching',
  'book_replace_guardian',
  'pair_vault_code',
  'SlotMode',
  'Pairing',
  'PairedRecord',
  'PairError',
];

function camel(name: string): string {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function words(source: string): Set<string> {
  return new Set(source.match(/[A-Za-z_][A-Za-z0-9_]*/g));
}

void test('no signer-surface name appears in the generated TypeScript or C++', () => {
  const identifiers = new Set([...words(typescript), ...words(ffiTypescript), ...words(cpp)]);
  const candidates = new Set(signerOnly.flatMap((name) => [name, camel(name)]));
  const found = [...candidates].filter((name) => identifiers.has(name) || cpp.includes(`_${name}`));
  assert.deepEqual(found, []);
});

void test('exported functions are exactly the TypeScript surface built so far', () => {
  const functions = [...typescript.matchAll(/^export (?:async )?function (\w+)/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(functions, [
    'canonicalRequest',
    'checkPairingUri',
    'compareChoice',
    'contractName',
    'delayExecuteCall',
    'delayItemHash',
    'delayQueueCall',
    'delayReleaseRequest',
    'delaySkipExpiredCall',
    'frameDecode',
    'frameEncode',
    'frameMovedVault',
    'guardianCancelCall',
    'guardianGasFloor',
    'guardianTopupCap',
    'intentForChoice',
    'intentOptions',
    'isBroadGrant',
    'limitApproval',
    'limitApproveCall',
    'matchFlags',
    'maxGuardedVaults',
    'maxOwnedVaults',
    'maxRiskSubjects',
    'movedVaultConfig',
    'newUnlimitedApprovals',
    'padGuardianAddresses',
    'padVaults',
    'parseFlags',
    'permit2AllowanceReads',
    'permit2InvalidateCall',
    'replaceGuardianTxMatching',
    'revokeCall',
    'safeExecCall',
    'safeTxHash',
    'solvePow',
    'summarize',
    'vaultPlan',
    'vaultReadCalls',
    'vaultSlots',
    'vaultVerify',
    'verifySignedResponse',
  ]);
});

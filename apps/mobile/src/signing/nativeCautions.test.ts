import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClientCaution } from './signer';

// Every caution the service can raise has to be accepted by the native parsers, because the
// native side refuses a request that carries a code the app may not raise. A code missing there
// turned a blocked verdict into "Can't sign right now".
const raisedByTheService: Record<ClientCaution, true> = {
  sources_disagree: true,
  address_lookalike: true,
  recipient_name_changed: true,
  recipient_is_contract: true,
  recipient_delegated: true,
  replaces_pending: true,
  clipboard_mismatch: true,
  intent_changed: true,
  implementation_changed: true,
  spender_is_eoa: true,
};

const moduleRoot = join(__dirname, '..', '..', 'modules', 'signer');
const allowlists = {
  android: join(moduleRoot, 'android/src/main/java/app/vigil/signer/logic/ReasonCode.kt'),
  ios: join(moduleRoot, 'ios/Logic/ReasonCode.swift'),
};
const iosAdapter = join(moduleRoot, 'ios/WithKeys/CoreKeysAdapter.swift');

// The codes inside the `clientRaised` set literal, read as a set so a longer name that merely
// contains a code cannot satisfy the check.
function clientRaisedCodes(source: string): Set<string> {
  const literal = /clientRaised(?:: Set<String>)?\s*=\s*(?:setOf\(|\[)([^)\]]*)[)\]]/.exec(source);
  if (literal?.[1] === undefined) throw new Error('clientRaised literal not found');
  return new Set([...literal[1].matchAll(/"([a-z_]+)"/g)].map((match) => match[1] ?? ''));
}

describe('native allowlist of codes the app may raise', () => {
  const android = clientRaisedCodes(readFileSync(allowlists.android, 'utf8'));
  const ios = clientRaisedCodes(readFileSync(allowlists.ios, 'utf8'));

  it('is the same set on Android and iOS', () => {
    expect([...android].sort()).toEqual([...ios].sort());
  });

  it.each(Object.keys(raisedByTheService))('lists %s on Android and iOS', (code) => {
    expect(android.has(code)).toBe(true);
    expect(ios.has(code)).toBe(true);
  });

  it.each(Object.keys(raisedByTheService))('maps %s to a core code on iOS', (code) => {
    expect(readFileSync(iosAdapter, 'utf8')).toContain(`"${code}":`);
  });
});

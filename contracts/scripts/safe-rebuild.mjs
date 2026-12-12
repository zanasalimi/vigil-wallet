// Rebuilds the four Safe v1.4.1 contracts the vault pins from the vendored sources with solc
// 0.7.6, the compiler Safe used, and compares the runtime code with the code on chain
// (fixtures/pinned-code.json). The settings are Safe's own: its hardhat config passes none, so
// the optimizer is off.
//
// The two must agree byte for byte except for the 32-byte IPFS hash in each metadata trailer. That
// hash covers the compiler's metadata, which records the source paths and settings of the build
// tool, and Safe's deployment build is not published, so the hash cannot be reproduced here. The
// code before each hash and the compiler version after it are compared in full, and the runtime
// code on chain is the second check: it is what the tests run.
//
// The compiler is looked up where Foundry keeps the ones it manages, or in SOLC_0_7_6. Without
// it the check is skipped on a developer machine and fails in CI.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = join(root, 'lib/safe-smart-account');
const VERSION = '0.7.6+commit.7338295f';

const svm =
  process.platform === 'win32'
    ? join(process.env.APPDATA ?? '', 'svm')
    : join(homedir(), '.local/share/svm');
const solc = process.env.SOLC_0_7_6 ?? join(svm, '0.7.6', 'solc-0.7.6');
if (!existsSync(solc)) {
  if (process.env.CI) {
    process.stderr.write(`solc 0.7.6 is required in CI and was not found at ${solc}\n`);
    process.exit(1);
  }
  process.stdout.write('solc 0.7.6 not found; skipping the Safe rebuild.\n');
  process.exit(0);
}
const reported = execFileSync(solc, ['--version']).toString();
if (!reported.includes(VERSION)) {
  process.stderr.write(`expected solc ${VERSION}, found:\n${reported}`);
  process.exit(1);
}

const sources = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith('.sol')) {
      sources[relative(sourceRoot, path).split(sep).join('/')] = {
        content: readFileSync(path, 'utf8'),
      };
    }
  }
})(join(sourceRoot, 'contracts'));

const input = {
  language: 'Solidity',
  sources,
  settings: {
    optimizer: { enabled: false, runs: 200 },
    outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } },
  },
};
const output = JSON.parse(
  execFileSync(solc, ['--standard-json'], { input: JSON.stringify(input), maxBuffer: 1 << 28 }),
);
const errors = (output.errors ?? []).filter((e) => e.severity === 'error');
if (errors.length > 0) {
  process.stderr.write(`${errors.map((e) => e.formattedMessage).join('\n')}\n`);
  process.exit(1);
}

// The singleton at the pinned address is SafeL2: it emits the events an L2 indexer needs.
const targets = [
  ['contracts/SafeL2.sol', 'SafeL2', 'SAFE_SINGLETON'],
  ['contracts/proxies/SafeProxyFactory.sol', 'SafeProxyFactory', 'SAFE_PROXY_FACTORY'],
  [
    'contracts/handler/CompatibilityFallbackHandler.sol',
    'CompatibilityFallbackHandler',
    'FALLBACK_HANDLER',
  ],
  ['contracts/libraries/MultiSendCallOnly.sol', 'MultiSendCallOnly', 'MULTISEND_CALL_ONLY'],
];
const pinned = JSON.parse(readFileSync(join(root, 'fixtures/pinned-code.json'), 'utf8')).pins;

// Every solc 0.7.6 trailer is a2 64 'ipfs' 58 22 12 20, a 32-byte hash, then 64 'solc' 43 00 07
// 06 00 33. The factory carries two: its own, and that of the proxy code it deploys.
const trailer = /a2646970667358221220[0-9a-f]{64}64736f6c63430007060033/g;
const masked = (code) => code.replace(trailer, 'a2646970667358221220<hash>64736f6c63430007060033');
const trailers = (code) => (code.match(trailer) ?? []).length;
let failed = false;
for (const [file, name, pin] of targets) {
  const rebuilt = `0x${output.contracts[file][name].evm.deployedBytecode.object}`;
  const chain = pinned[pin].code;
  const same =
    trailers(chain) > 0 &&
    trailers(rebuilt) === trailers(chain) &&
    masked(rebuilt) === masked(chain);
  const exact = rebuilt === chain;
  process.stdout.write(
    `${name}: ${exact ? 'identical' : same ? 'identical except the metadata hashes' : 'DIFFERS'} (${(chain.length - 2) / 2} bytes)\n`,
  );
  failed ||= !same;
}
if (failed) process.exit(1);

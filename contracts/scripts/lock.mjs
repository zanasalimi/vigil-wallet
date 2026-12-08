// Rebuilds the canceller and compares it with canceller.lock.json, the copy the Rust core
// embeds and checks chain code against. `--write` replaces the lock file after a deliberate
// change to the contract or the compiler settings.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = join(root, 'canceller.lock.json');

execFileSync('forge', ['build', '--force', '--root', root], { stdio: 'inherit' });
const artifact = JSON.parse(readFileSync(join(root, 'out/Canceller.sol/Canceller.json'), 'utf8'));
const config = readFileSync(join(root, 'foundry.toml'), 'utf8');

const strip = (hex) => hex.replace(/^0x/, '');
const names = new Map();
(function walk(node) {
  if (node && typeof node === 'object') {
    if (node.nodeType === 'VariableDeclaration' && node.mutability === 'immutable') {
      names.set(String(node.id), node.name.toLowerCase());
    }
    Object.values(node).forEach(walk);
  }
})(artifact.ast);

const runtime = strip(artifact.deployedBytecode.object);
const immutables = {};
for (const [id, spots] of Object.entries(artifact.deployedBytecode.immutableReferences)) {
  const name = names.get(id);
  immutables[name] = spots.map((spot) => {
    if (spot.length !== 32) throw new Error(`immutable ${name} is not one word`);
    return spot.start;
  });
}

function keccak256(hex) {
  // Node ships no keccak; forge does.
  return execFileSync('cast', ['keccak', `0x${hex}`])
    .toString()
    .trim();
}

let template = runtime;
for (const spots of Object.values(immutables)) {
  for (const start of spots) {
    template = template.slice(0, start * 2) + '00'.repeat(32) + template.slice((start + 32) * 2);
  }
}

const lock = {
  solc: /solc = "([^"]+)"/.exec(config)[1],
  evm_version: /evm_version = "([^"]+)"/.exec(config)[1],
  optimizer_runs: Number(/optimizer_runs = (\d+)/.exec(config)[1]),
  // Constructor arguments (safe, delay, guardian as three words) are appended to this.
  creation_code: strip(artifact.bytecode.object),
  // Runtime code with the three immutable words zeroed.
  runtime_template: template,
  immutables,
  runtime_template_keccak256: keccak256(template),
};
const text = `${JSON.stringify(lock, null, 2)}\n`;

if (process.argv.includes('--write')) {
  writeFileSync(lockPath, text);
  console.log(`wrote ${lockPath}`);
} else if (JSON.stringify(JSON.parse(readFileSync(lockPath, 'utf8'))) !== JSON.stringify(lock)) {
  console.error(
    'canceller.lock.json differs from a fresh build; run `node scripts/lock.mjs --write` if the change is intended',
  );
  process.exit(1);
} else {
  console.log('canceller.lock.json matches a fresh build');
}

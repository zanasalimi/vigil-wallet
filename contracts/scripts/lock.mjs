// Rebuilds the canceller and compares the result with the lock files the Rust core embeds
// and checks chain code against. `--write` replaces them after a deliberate change to the
// contract or the compiler settings.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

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

const immutables = {};
for (const [id, spots] of Object.entries(artifact.deployedBytecode.immutableReferences)) {
  immutables[names.get(id)] = spots.map((spot) => {
    if (spot.length !== 32) throw new Error(`immutable ${names.get(id)} is not one word`);
    return spot.start;
  });
}

// Node ships no keccak; Foundry does.
const keccak256 = (hex) =>
  execFileSync('cast', ['keccak', `0x${hex}`])
    .toString()
    .trim();

let template = strip(artifact.deployedBytecode.object);
for (const spots of Object.values(immutables)) {
  for (const start of spots) {
    template = template.slice(0, start * 2) + '00'.repeat(32) + template.slice((start + 32) * 2);
  }
}
const creation = strip(artifact.bytecode.object);

// Two plain hex files so the core can embed them at compile time. The creation code takes the
// three constructor arguments (safe, delay, guardian) as words after it. The runtime template
// has the three immutable words zeroed.
const files = {
  'canceller.creation.hex': creation,
  'canceller.runtime.hex': template,
  'canceller.lock.json': `${JSON.stringify(
    {
      solc: /solc = "([^"]+)"/.exec(config)[1],
      evm_version: /evm_version = "([^"]+)"/.exec(config)[1],
      optimizer_runs: Number(/optimizer_runs = (\d+)/.exec(config)[1]),
      immutables,
      creation_code_keccak256: keccak256(creation),
      runtime_template_keccak256: keccak256(template),
    },
    null,
    2,
  )}\n`,
};

if (process.argv.includes('--write')) {
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(root, name), content);
  }
  process.stdout.write('wrote the canceller lock files\n');
} else {
  const stale = Object.entries(files).filter(([name, content]) => {
    const current = readFileSync(join(root, name), 'utf8');
    return name.endsWith('.json')
      ? JSON.stringify(JSON.parse(current)) !== JSON.stringify(JSON.parse(content))
      : current !== content;
  });
  if (stale.length > 0) {
    const list = stale.map(([name]) => name).join(', ');
    process.stderr.write(
      `${list} differ from a fresh build; run \`node scripts/lock.mjs --write\` if the change is intended\n`,
    );
    process.exit(1);
  }
  process.stdout.write('the canceller lock files match a fresh build\n');
}

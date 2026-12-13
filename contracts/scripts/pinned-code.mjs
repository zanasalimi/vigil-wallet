// Refreshes fixtures/pinned-code.json: the runtime code at every address in pins.rs, read from
// the chains the app supports. The vault tests install this code at the pinned addresses, so
// they run the deployments the app talks to without a network. Pass one RPC URL per chain; the
// code must be identical on all of them, which is what lets the core share one set of pins.
//
//   node scripts/pinned-code.mjs https://sepolia.base.org https://mainnet.base.org
//
// With `--check` as the first argument nothing is written; the script fails if the chains differ
// from the committed file.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args[0] === '--check';
const urls = check ? args.slice(1) : args;
if (urls.length === 0) {
  process.stderr.write('usage: node scripts/pinned-code.mjs [--check] <rpc-url>...\n');
  process.exit(2);
}

const pins = readFileSync(join(root, '../crates/core/src/vault/pins.rs'), 'utf8');
const addresses = [
  ...pins.matchAll(/pub const (\w+): Address = address!\("([0-9a-fA-F]{40})"\);/g),
].map(([, name, hex]) => [name, `0x${hex}`]);
if (addresses.length === 0) throw new Error('no addresses found in pins.rs');

// Foundry's `cast` is already needed by the lock check, so no HTTP client is added.
function cast(...castArgs) {
  return execFileSync('cast', castArgs, { encoding: 'utf8', timeout: 60_000 }).trim();
}

const chains = [];
const result = {};
for (const url of urls) {
  chains.push(Number(cast('chain-id', '--rpc-url', url)));
  for (const [name, address] of addresses) {
    const code = cast('code', address, '--rpc-url', url);
    if (code === '0x') throw new Error(`${name} has no code on chain ${chains.at(-1)}`);
    if (result[name] !== undefined && result[name].code !== code) {
      throw new Error(`${name} differs between chains`);
    }
    result[name] = { address, code };
  }
}

const out = { chains: chains.sort((a, b) => a - b), pins: result };
const text = `${JSON.stringify(out, null, 2)}\n`;
const file = join(root, 'fixtures/pinned-code.json');
if (check) {
  if (readFileSync(file, 'utf8') !== text) {
    process.stderr.write('fixtures/pinned-code.json differs from the chains\n');
    process.exit(1);
  }
  process.stdout.write('fixtures/pinned-code.json matches the chains\n');
} else {
  writeFileSync(file, text);
  process.stdout.write(
    `wrote ${addresses.length} contracts, identical on chains ${out.chains.join(', ')}\n`,
  );
}

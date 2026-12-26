import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const here = import.meta.dirname;
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const schema = readJson(join(here, 'schema.json'));
const casesDir = join(here, 'cases');
const fixtures = readdirSync(casesDir)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => {
    const text = readFileSync(join(casesDir, name), 'utf8');
    return { file: name, text, fixture: JSON.parse(text) };
  });
const threatModel = readFileSync(join(here, '..', '..', 'THREAT_MODEL.md'), 'utf8');
const readme = readFileSync(join(here, 'README.md'), 'utf8');

// The subset of JSON Schema 2020-12 that `validate` implements. A keyword outside this list
// would be silently ignored, so the schema is not allowed to use one.
const ANNOTATIONS = new Set(['$schema', '$id', '$defs', 'title', 'description']);
const ASSERTIONS = new Set([
  '$ref',
  'type',
  'const',
  'enum',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'required',
  'properties',
  'additionalProperties',
  'propertyNames',
  'minProperties',
  'prefixItems',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'allOf',
  'oneOf',
  'if',
  'then',
]);

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function typeMatches(type, value) {
  switch (type) {
    case 'object':
      return isObject(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isInteger(value);
    case 'string':
    case 'boolean':
      return typeof value === type;
    default:
      throw new Error(`validator does not implement type ${type}`);
  }
}

function resolveRef(ref) {
  const match = /^#\/\$defs\/([a-z0-9_]+)$/.exec(ref);
  if (!match || !(match[1] in schema.$defs)) throw new Error(`unresolvable $ref ${ref}`);
  return schema.$defs[match[1]];
}

/** Returns a list of "path: problem" strings; empty when `value` is valid. */
function validate(node, value, path = '$') {
  if (node === true) return [];
  if (node === false) return [`${path}: not allowed`];
  const errors = [];
  const fail = (problem) => errors.push(`${path}: ${problem}`);
  const nested = (sub, v, p) => errors.push(...validate(sub, v, p));

  if (node.$ref) nested(resolveRef(node.$ref), value, path);
  if (node.type) {
    const types = [node.type].flat();
    if (!types.some((t) => typeMatches(t, value))) fail(`expected ${types.join(' or ')}`);
  }
  if ('const' in node && !isDeepStrictEqual(node.const, value)) {
    fail(`expected ${JSON.stringify(node.const)}`);
  }
  if (node.enum && !node.enum.some((e) => isDeepStrictEqual(e, value))) {
    fail(`${JSON.stringify(value)} is not one of ${node.enum.join(', ')}`);
  }
  if (typeof value === 'string') {
    const length = [...value].length;
    if (node.pattern && !new RegExp(node.pattern, 'u').test(value))
      fail(`does not match ${node.pattern}`);
    if (node.minLength !== undefined && length < node.minLength)
      fail(`shorter than ${node.minLength}`);
    if (node.maxLength !== undefined && length > node.maxLength)
      fail(`longer than ${node.maxLength}`);
  }
  if (typeof value === 'number') {
    if (node.minimum !== undefined && value < node.minimum) fail(`below ${node.minimum}`);
    if (node.maximum !== undefined && value > node.maximum) fail(`above ${node.maximum}`);
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    for (const key of node.required ?? []) if (!(key in value)) fail(`missing ${key}`);
    if (node.minProperties !== undefined && keys.length < node.minProperties) {
      fail(`fewer than ${node.minProperties} properties`);
    }
    for (const key of keys) {
      if (node.propertyNames) nested(node.propertyNames, key, `${path}.${key} (name)`);
      if (node.properties && key in node.properties) {
        nested(node.properties[key], value[key], `${path}.${key}`);
      } else if (node.additionalProperties !== undefined) {
        nested(node.additionalProperties, value[key], `${path}.${key}`);
      }
    }
  }
  if (Array.isArray(value)) {
    const prefix = node.prefixItems ?? [];
    value.forEach((item, i) => {
      const sub = i < prefix.length ? prefix[i] : node.items;
      if (sub !== undefined) nested(sub, item, `${path}[${i}]`);
    });
    if (node.minItems !== undefined && value.length < node.minItems)
      fail(`fewer than ${node.minItems} items`);
    if (node.maxItems !== undefined && value.length > node.maxItems)
      fail(`more than ${node.maxItems} items`);
    if (node.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) {
      fail('items are not unique');
    }
  }
  for (const sub of node.allOf ?? []) nested(sub, value, path);
  if (node.oneOf) {
    const passing = node.oneOf.filter((sub) => validate(sub, value, path).length === 0).length;
    if (passing !== 1) fail(`matches ${passing} of the oneOf alternatives, expected exactly 1`);
  }
  if (node.if && validate(node.if, value, path).length === 0 && node.then)
    nested(node.then, value, path);
  return errors;
}

function* subschemas(node) {
  if (!isObject(node)) return;
  yield node;
  for (const key of ['properties', '$defs']) {
    for (const child of Object.values(node[key] ?? {})) yield* subschemas(child);
  }
  for (const key of ['allOf', 'oneOf', 'prefixItems']) {
    for (const child of node[key] ?? []) yield* subschemas(child);
  }
  for (const key of ['items', 'additionalProperties', 'propertyNames', 'if', 'then']) {
    yield* subschemas(node[key]);
  }
}

/** Threat IDs from the tables of section 6, keyed by the letter of their subsection. */
function threatIdsByArea(markdown) {
  const section = markdown.split(/^## 6\. .*$/m)[1].split(/^## 7\. /m)[0];
  const byArea = new Map();
  let area = null;
  for (const line of section.split('\n')) {
    const heading = /^### ([A-Z])\. /.exec(line);
    if (heading) area = heading[1];
    const row = /^\| ([A-Z][0-9]+) \|/.exec(line);
    if (row && area) byArea.set(area, [...(byArea.get(area) ?? []), row[1]]);
  }
  return byArea;
}

/** Rows of the first table under a level-2 heading, as arrays of trimmed cells. */
function tableRows(markdown, heading) {
  const body = markdown.split(`\n## ${heading}\n`)[1];
  assert.ok(body, `README.md has no "## ${heading}" section`);
  return body
    .split(/\n## /)[0]
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    );
}

/** Every JSON-RPC request object inside a fixture input. */
function rpcRequests(fixture) {
  if (fixture.kind === 'walletconnect_request') {
    return fixture.input.event === 'session_request' ? [fixture.input.params.request] : [];
  }
  return 'method' in fixture.input ? [fixture.input] : [];
}

/** Typed data is signed from these requests, so the first release refused them all. */
function signsTypedData(fixture) {
  if (fixture.kind === 'typed_data' || fixture.kind === 'safe_tx') return true;
  return rpcRequests(fixture).some((request) => request.method.startsWith('eth_signTypedData'));
}

function containsNumber(value) {
  if (typeof value === 'number') return true;
  if (Array.isArray(value)) return value.some(containsNumber);
  if (isObject(value)) return Object.values(value).some(containsNumber);
  return false;
}

const areas = threatIdsByArea(threatModel);
const allThreatIds = new Set([...areas.values()].flat());
const coveredAreaIds = ['S', 'V', 'D', 'A', 'U'].flatMap((area) => areas.get(area) ?? []);
const countByThreat = (role) => {
  const counts = new Map();
  for (const { fixture } of fixtures.filter((f) => f.fixture.role === role)) {
    for (const id of fixture.threat_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
};
const attackCounts = countByThreat('attack');
const controlCounts = countByThreat('control');

describe('schema', () => {
  test('uses only keywords the validator implements', () => {
    for (const node of subschemas(schema)) {
      for (const key of Object.keys(node)) {
        assert.ok(ANNOTATIONS.has(key) || ASSERTIONS.has(key), `unsupported keyword ${key}`);
      }
    }
  });

  test('every reason code is used by at least one fixture', () => {
    const used = new Set(fixtures.flatMap(({ fixture }) => fixture.expected.reasons));
    const unused = schema.$defs.reason.enum.filter((code) => !used.has(code));
    assert.deepEqual(unused, []);
  });
});

describe('fixtures', () => {
  test('the corpus is not empty', () => {
    assert.ok(fixtures.length > 0);
  });

  for (const { file, text, fixture } of fixtures) {
    describe(file, () => {
      test('matches the schema', () => {
        assert.deepEqual(validate(schema, fixture), []);
      });

      test('is ASCII, so invisible and lookalike characters are written as escapes', () => {
        assert.match(text, /^[\t\n -~]*$/);
      });

      test('id matches the file name', () => {
        assert.equal(`${fixture.id}.json`, file);
      });

      test('threat ids exist in THREAT_MODEL.md', () => {
        for (const id of fixture.threat_ids)
          assert.ok(allThreatIds.has(id), `unknown threat ${id}`);
      });

      test('summary carries no JSON numbers', () => {
        assert.equal(containsNumber(fixture.expected.summary), false);
      });

      test('typed data parameters are complete EIP-712 documents', () => {
        for (const request of rpcRequests(fixture)) {
          if (request.method !== 'eth_signTypedData_v4') continue;
          const doc = JSON.parse(request.params[1]);
          assert.ok(Array.isArray(doc.types.EIP712Domain), 'types.EIP712Domain');
          assert.ok(doc.primaryType in doc.types, 'primaryType is defined in types');
          assert.ok(isObject(doc.domain) && isObject(doc.message), 'domain and message');
        }
      });

      test('carries the first-release marker exactly when it asks for a typed-data signature', () => {
        assert.equal('first_release' in fixture, signsTypedData(fixture));
      });

      test('WalletConnect chain matches chain_id', () => {
        if (fixture.input.event !== 'session_request') return;
        assert.equal(fixture.input.params.chainId, `eip155:${fixture.chain_id}`);
      });
    });
  }

  test('an attack stopped without a reason code is refused, or a token that is only hidden', () => {
    for (const { fixture } of fixtures) {
      const { verdict, reasons } = fixture.expected;
      if (fixture.role !== 'attack' || reasons.length > 0) continue;
      const hidesToken =
        fixture.kind === 'token_metadata' ||
        fixture.input.params?.request?.method === 'wallet_watchAsset';
      assert.equal(verdict, hidesToken ? 'caution' : 'refused', fixture.id);
    }
  });

  test('ids are unique', () => {
    const ids = fixtures.map(({ fixture }) => fixture.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('every kind has three benign controls, except eth_sign, which is always refused', () => {
    for (const kind of schema.properties.kind.enum) {
      const controls = fixtures.filter(
        ({ fixture }) => fixture.kind === kind && fixture.role === 'control',
      ).length;
      if (kind === 'eth_sign') assert.equal(controls, 0);
      else assert.ok(controls >= 3, `${kind} has ${String(controls)} controls`);
    }
  });
});

describe('coverage of THREAT_MODEL.md areas S, V, D, A and U', () => {
  const untestable = new Map(
    tableRows(readme, 'Not fixture-testable').map(([id, reason]) => [id, reason]),
  );

  test('the threat model lists threats in every area', () => {
    for (const area of ['S', 'V', 'D', 'A', 'U']) assert.ok(areas.get(area)?.length, area);
  });

  test('every threat has an attack fixture or a reason it cannot have one, never both', () => {
    for (const id of coveredAreaIds) {
      const hasFixture = attackCounts.has(id);
      assert.ok(hasFixture !== untestable.has(id), `${id}: fixture ${String(hasFixture)}`);
    }
  });

  test('the not fixture-testable table names only real threats, each with a reason', () => {
    for (const [id, reason] of untestable) {
      assert.ok(coveredAreaIds.includes(id), `${id} is not in areas S, V, D, A or U`);
      assert.ok(reason.length > 0, `${id} has no reason`);
    }
  });

  test('the README coverage table matches the fixtures', () => {
    const table = tableRows(readme, 'Coverage').map(([id, attacks, controls]) => [
      id,
      Number(attacks),
      Number(controls),
    ]);
    const actual = coveredAreaIds
      .filter((id) => attackCounts.has(id))
      .map((id) => [id, attackCounts.get(id), controlCounts.get(id) ?? 0]);
    assert.deepEqual(table, actual);
  });
});

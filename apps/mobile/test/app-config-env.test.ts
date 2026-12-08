import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadRootEnv, presentValues } from '../app.config';

const name = 'VIGIL_ROOT_ENV_TEST';
const clear = () => Reflect.deleteProperty(process.env, name);

function layout(rootEnv: string | null, appEnv: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'vigil-env-'));
  const app = join(root, 'apps', 'mobile');
  mkdirSync(app, { recursive: true });
  if (rootEnv !== null) writeFileSync(join(root, '.env'), rootEnv);
  if (appEnv !== null) writeFileSync(join(app, '.env'), appEnv);
  return app;
}

describe('loadRootEnv', () => {
  afterEach(() => {
    clear();
  });

  it('reads the repo root file when the app has none', () => {
    loadRootEnv(layout(`${name}="from-root"\n`, null));
    expect(process.env[name]).toBe('from-root');
  });

  it('leaves the root file alone when the app has its own', () => {
    loadRootEnv(layout(`${name}=from-root\n`, `OTHER=1\n`));
    expect(process.env[name]).toBeUndefined();
  });

  it('keeps a value already set in the shell', () => {
    process.env[name] = 'from-shell';
    loadRootEnv(layout(`${name}=from-root\n`, null));
    expect(process.env[name]).toBe('from-shell');
  });

  it('does nothing when no file exists', () => {
    expect(() => {
      loadRootEnv(layout(null, null));
    }).not.toThrow();
  });
});

describe('presentValues', () => {
  it('keeps the values that are set and leaves out the ones that are not', () => {
    expect(presentValues({ a: 'x', b: null, c: 'y' })).toEqual({ a: 'x', c: 'y' });
  });

  it('returns nothing when nothing is set', () => {
    expect(presentValues({ a: null })).toEqual({});
  });
});

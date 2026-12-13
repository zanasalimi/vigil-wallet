import type { ConfigContext } from 'expo/config';

import buildConfig from '../app.config';

const name = 'EAS_PROJECT_ID';
const context: ConfigContext = {
  projectRoot: '.',
  staticConfigPath: null,
  packageJsonPath: null,
  config: {},
};
const extraOf = () => buildConfig(context).extra;

describe('EAS project id', () => {
  // The React Native typings make `process.env` untyped, so the value is checked before it is kept.
  const present: unknown = process.env[name];
  const original = typeof present === 'string' ? present : undefined;
  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = original;
  });

  it('is read from the environment into extra.eas.projectId', () => {
    process.env[name] = 'project-id-for-test';
    expect(extraOf()).toMatchObject({ eas: { projectId: 'project-id-for-test' } });
  });

  it('is left out when unset or empty', () => {
    Reflect.deleteProperty(process.env, name);
    expect(extraOf()).not.toHaveProperty('eas');
    process.env[name] = '';
    expect(extraOf()).not.toHaveProperty('eas');
  });

  it('keeps an eas block that app.json already carries', () => {
    process.env[name] = 'project-id-for-test';
    const extra = buildConfig({ ...context, config: { extra: { eas: { other: 1 } } } }).extra;
    expect(extra).toMatchObject({ eas: { other: 1, projectId: 'project-id-for-test' } });
  });
});

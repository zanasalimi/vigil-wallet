import type { ConfigContext } from 'expo/config';

import buildConfig from '../app.config';

const name = 'GOOGLE_SERVICES_JSON';
const context: ConfigContext = {
  projectRoot: '.',
  staticConfigPath: null,
  packageJsonPath: null,
  config: { android: { package: 'app.vigil.wallet' } },
};

describe('Android push configuration', () => {
  // The React Native typings make `process.env` untyped, so the value is checked before it is kept.
  const present: unknown = process.env[name];
  const original = typeof present === 'string' ? present : undefined;
  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = original;
  });

  it('points the build at the Firebase file named in the environment', () => {
    process.env[name] = '/secrets/google-services.json';
    expect(buildConfig(context).android).toEqual({
      package: 'app.vigil.wallet',
      googleServicesFile: '/secrets/google-services.json',
    });
  });

  it('builds without push when no file is named', () => {
    Reflect.deleteProperty(process.env, name);
    expect(buildConfig(context).android).toEqual({ package: 'app.vigil.wallet' });
  });
});

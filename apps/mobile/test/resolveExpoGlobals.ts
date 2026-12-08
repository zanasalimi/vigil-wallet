// Expo installs these globals as lazy getters. Left unresolved they are required while Jest
// tears the environment down, which the mutation runner reports as a failed run.
const lazyGlobals = [
  'TextDecoderStream',
  'TextEncoderStream',
  'URL',
  'URLSearchParams',
  'DOMException',
  '__ExpoImportMetaRegistry',
  'structuredClone',
  'fetch',
];

for (const name of lazyGlobals) Reflect.get(globalThis, name);

import { bindSession } from './createServices';

// The module under test pulls in the polyfill as a side effect, so the mock leaves a mark.
const marks = globalThis as { randomSourceInstalled?: boolean };

jest.mock('react-native-get-random-values', () => {
  (globalThis as { randomSourceInstalled?: boolean }).randomSourceInstalled = true;
  return {};
});
jest.mock('@vigil/core-ffi', () => ({}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

describe('createServices', () => {
  it('installs the random source Hermes lacks before a session asks for random bytes', () => {
    expect(bindSession).toBeDefined();
    expect(marks.randomSourceInstalled).toBe(true);
  });
});

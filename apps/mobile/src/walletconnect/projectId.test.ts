import { readProjectId } from './projectId';

const valid = '0123456789abcdef0123456789abcdef';

describe('readProjectId', () => {
  it('returns a 32-character hex project id from the app config', () => {
    expect(readProjectId({ walletConnectProjectId: valid })).toBe(valid);
  });

  it.each([undefined, null, '', 'short', 'g'.repeat(32), 42, `${valid}0`])(
    'treats %p as not configured',
    (value) => {
      expect(readProjectId({ walletConnectProjectId: value })).toBeNull();
    },
  );

  it('treats a missing extra block as not configured', () => {
    expect(readProjectId(undefined)).toBeNull();
  });
});

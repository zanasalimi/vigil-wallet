import { easProjectId } from './projectId';

describe('easProjectId', () => {
  it('reads the project id Expo writes under extra.eas', () => {
    expect(easProjectId({ eas: { projectId: '1b2c3d4e-0000-4000-8000-000000000000' } })).toBe(
      '1b2c3d4e-0000-4000-8000-000000000000',
    );
  });

  it.each([
    undefined,
    null,
    {},
    { eas: null },
    { eas: {} },
    { eas: { projectId: 7 } },
    { eas: { projectId: '' } },
  ])('is null for %j', (extra) => {
    expect(easProjectId(extra)).toBeNull();
  });
});
